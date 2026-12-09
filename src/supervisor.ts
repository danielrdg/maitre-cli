// One detached process per commis. It runs one Claude turn, records how it ended, and after a report waits
// for the cooling time and archives the commis, unless that would lose work.
import { spawn } from 'node:child_process';
import { accountEnv, clearMark, describeMark, markExhausted, marks, priority } from './accounts.js';
import { loadConfig } from './config.js';
import { archive, BEAT_MS, MAX_TEXT, movedPrompt, selfCommand } from './crew.js';
import { ghPrCheck, pendingWork, type PrCheck } from './git.js';
import { inheritedMcp } from './mcp.js';
import { childEnv, claudeCommand } from './proc.js';
import { isOpen, readRoom, updateRoom, type Room } from './rooms.js';
import { turnReader, type Outcome } from './signals.js';

const log = (s: string) => process.stdout.write(`${new Date().toISOString()} ${s}\n`);

export interface SuperviseOpts {
  prCheck?: PrCheck;
  // How often a napping commis is looked at again.
  recheckMs?: number;
}

// Still ours: nobody archived the room or started another supervisor for it.
function mine(room: string, env: NodeJS.ProcessEnv): Room | undefined {
  const r = readRoom(room, env);
  return isOpen(r) && r.supervisor?.pid === process.pid ? r : undefined;
}

export async function supervise(room: string, env: NodeJS.ProcessEnv = process.env, o: SuperviseOpts = {}): Promise<void> {
  updateRoom(room, () => ({ supervisor: { pid: process.pid, beatAt: Date.now() } }), env);
  const beat = setInterval(() => {
    if (mine(room, env)) updateRoom(room, () => ({ supervisor: { pid: process.pid, beatAt: Date.now() } }), env);
  }, BEAT_MS);
  try {
    // More than one turn only when the commis moves to another account; `tried` keeps it from going round.
    const tried = new Set<string>();
    while (mine(room, env)?.phase === 'starting') await turn(room, env, tried);
    await cool(room, env, o);
  } finally {
    clearInterval(beat);
    // A record must not point at a supervisor that has left: its pid will belong to something else.
    if (mine(room, env)) updateRoom(room, () => ({ supervisor: undefined }), env);
  }
}

async function turn(room: string, env: NodeJS.ProcessEnv, tried: Set<string>): Promise<void> {
  const rec = updateRoom(room, () => ({ phase: 'working', activity: undefined }), env);
  let outcome: Outcome;
  try {
    outcome = await runClaude(rec, env);
  } catch (err) {
    outcome = { ok: false, kind: 'error', text: (err as Error).message };
  }
  const now = mine(room, env);
  if (!now) return;
  log(`turn ended: ${outcome.ok ? 'ok' : outcome.kind} ${outcome.text}`);
  if (now.account !== undefined) {
    if (outcome.ok) clearMark(now.account, env);
    else if (outcome.kind === 'usage' || outcome.kind === 'credits') {
      const mark = markExhausted(now.account, { kind: outcome.kind, text: outcome.text, ...(outcome.resetsAt !== undefined ? { resetsAt: outcome.resetsAt } : {}) }, env);
      log(`account ${now.account} is ${describeMark(mark)}`);
      tried.add(now.account);
      const { failover } = loadConfig(env, log);
      const out = marks(env);
      const next = failover.enabled ? priority(loadConfig(env, log)).find((a) => !tried.has(a.name) && !out[a.name]) : undefined;
      if (next) {
        log(`moving ${room} from account ${now.account} to ${next.name}`);
        updateRoom(
          room,
          () => ({ account: next.name, sessionId: undefined, prompt: movedPrompt(now), phase: 'starting', claudePid: undefined, activity: undefined, question: undefined, report: undefined, failure: undefined }),
          env,
        );
        return;
      }
    }
  }
  if (!outcome.ok) {
    const failure = { kind: outcome.kind, text: outcome.text.slice(0, MAX_TEXT), ...(outcome.resetsAt !== undefined ? { resetsAt: outcome.resetsAt } : {}) };
    updateRoom(room, () => ({ phase: 'failed', failure, claudePid: undefined, activity: undefined }), env);
  } else if (now.question !== undefined) {
    updateRoom(room, () => ({ phase: 'asking', claudePid: undefined, activity: undefined }), env);
  } else {
    // The report does not depend on Claude remembering to send one: its last message stands in.
    const text = now.report?.text ?? outcome.text.slice(0, MAX_TEXT);
    updateRoom(room, () => ({ phase: 'reported', report: { at: Date.now(), text }, claudePid: undefined, activity: undefined }), env);
  }
}

function runClaude(rec: Room, env: NodeJS.ProcessEnv): Promise<Outcome> {
  const { crew } = loadConfig(env, log);
  const self = selfCommand(env);
  // Throws if the account was removed: the commis must not fall back to some other login.
  const account = accountEnv(rec.account, childEnv(env));
  if (account.dropped.length > 0) log(`ignoring ${account.dropped.join(', ')} so that account ${rec.account} uses its own login`);
  const [cmd, ...pre] = claudeCommand(env);
  const args = [
    ...pre,
    '-p',
    ...inheritedMcp(rec.account, env),
    '--output-format', 'stream-json',
    '--verbose',
    '--permission-mode', crew.permissionMode,
    '--permission-prompts', 'none',
    ...(rec.model ? ['--model', rec.model] : []),
    ...(rec.sessionId ? ['--resume', rec.sessionId] : []),
    '--allowedTools', `Bash(${self} crew ask:*)`, `Bash(${self} crew report:*)`, ...crew.allowedTools,
  ];
  const reader = turnReader();
  return new Promise((done, fail) => {
    const child = spawn(cmd!, args, { cwd: rec.worktree, env: { ...account.env, MAITRE_CLI_ROOM: rec.room }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    child.on('error', fail);
    if (child.pid !== undefined) updateRoom(rec.room, () => ({ claudePid: child.pid }), env);
    let rest = '';
    let stderr = '';
    let activity: string | undefined;
    const line = (l: string) => {
      const seen = reader.feed(l);
      if (seen.sessionId) updateRoom(rec.room, () => ({ sessionId: seen.sessionId }), env);
      if (seen.activity && seen.activity !== activity) {
        activity = seen.activity;
        updateRoom(rec.room, () => ({ activity }), env);
      }
    };
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop()!;
      lines.forEach(line);
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr = (stderr + d).slice(-2000);
      process.stderr.write(d);
    });
    child.on('close', (code) => {
      line(rest);
      const outcome = reader.outcome(code);
      done(!outcome.ok && outcome.kind === 'error' && stderr.trim() ? { ...outcome, text: `${outcome.text}: ${stderr.trim()}` } : outcome);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(rec.prompt ?? rec.brief ?? '');
  });
}

async function cool(room: string, env: NodeJS.ProcessEnv, o: SuperviseOpts): Promise<void> {
  const prCheck = o.prCheck ?? ghPrCheck;
  const recheckMs = o.recheckMs ?? 60_000;
  for (;;) {
    const r = mine(room, env);
    if (!r || (r.phase !== 'reported' && r.phase !== 'napping')) return;
    const left = (r.report?.at ?? 0) + loadConfig(env, log).crew.coolMinutes * 60_000 - Date.now();
    if (left > 0) {
      await new Promise((f) => setTimeout(f, Math.min(left, recheckMs)));
      continue;
    }
    let reason = pendingWork(r, prCheck);
    if (!reason) {
      try {
        log(archive(room, { prCheck }, env));
        return;
      } catch (err) {
        reason = (err as Error).message;
      }
    }
    if (reason !== r.napReason) log(`napping: ${reason}`);
    updateRoom(room, () => ({ phase: 'napping', napReason: reason }), env);
    await new Promise((f) => setTimeout(f, recheckMs));
  }
}
