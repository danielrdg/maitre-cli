// One detached process per commis. It runs one Claude turn, records how it ended, and after a report waits
// for the cooling time and archives the commis, unless that would lose work.
import { spawn } from 'node:child_process';
import { accountEnv, clearMark, describeMark, markExhausted, marks, priority } from './accounts.js';
import { advance, afterSecond, READ_ONLY, roleOf, rolePrompt, say, stationOf, type Objection, type Second, type SecondAnswer, type Step } from './brigade.js';
import { commandOf } from './checks.js';
import { judgePrompt, readDiff, reviewPrompt, runCodex, secondReviewFor, type CodexResult } from './codex.js';
import { loadConfig } from './config.js';
import { ahead, archive, BEAT_MS, detach, logFile, MAX_TEXT, modelOf, movedPrompt, QUEUED, selfCommand } from './crew.js';
import { lacksDependencies, recordFriction, type Event } from './friction.js';
import { changedFiles, ghPrCheck, git, pendingWork, snapshot, type PrCheck } from './git.js';
import { inheritedMcp } from './mcp.js';
import { childEnv, claudeCommand, killTree } from './proc.js';
import { isOpen, readRoom, updateRoom, type FailureKind, type Room, type Spend } from './rooms.js';
import { addRule, repoKey } from './rules.js';
import { turnReader, type Outcome, type Spent } from './signals.js';

const log = (s: string) => process.stdout.write(`${new Date().toISOString()} ${s}\n`);

export interface SuperviseOpts {
  prCheck?: PrCheck;
  // How often a napping commis is looked at again.
  recheckMs?: number;
  // These replace the configured times, for tests.
  retryMs?: number;
  idleMs?: number;
  queueMs?: number;
  // Called with the room when an improvement was approved and improve.auto is on.
  ship?: (room: string) => void;
}

// The friction log must never keep a turn from ending.
function note(room: string, env: NodeJS.ProcessEnv, events: Event[]): void {
  try {
    recordFriction(room, events, env);
  } catch (err) {
    log(`could not record friction: ${(err as Error).message}`);
  }
}

const sleep = (ms: number) => new Promise((f) => setTimeout(f, ms));

// Errors that pass by themselves: the same turn is worth starting again.
const PASSING: readonly FailureKind[] = ['throttled', 'server', 'stalled'];

// A resumed session reports what it cost since its beginning, so only what is new counts. The tokens are of the turn
// alone. A total below the last one did not go on from it, and counts whole.
function ofTurn(r: Room, s: Spent): { spent: Spent; seen: Pick<Room, 'sessionUsd'> } {
  if (!r.sessionId) return { spent: s, seen: {} };
  const before = r.sessionUsd?.[r.sessionId] ?? 0;
  return { spent: { ...s, usd: s.usd >= before ? s.usd - before : s.usd }, seen: { sessionUsd: { ...r.sessionUsd, [r.sessionId]: s.usd } } };
}

const plus = (a: Spend | undefined, s: Spent): Spend => ({ usd: (a?.usd ?? 0) + s.usd, in: (a?.in ?? 0) + s.in, out: (a?.out ?? 0) + s.out, turns: (a?.turns ?? 0) + 1 });

// Waits until this commis is one of the crew.maxActive that may run Claude. False when the room is no longer ours.
async function place(room: string, env: NodeJS.ProcessEnv, o: SuperviseOpts): Promise<boolean> {
  for (;;) {
    const r = mine(room, env);
    if (r?.phase !== 'starting') return false;
    const max = loadConfig(env, log).crew.maxActive;
    if (max === 0 || ahead(r, env) < max) return true;
    if (r.activity !== QUEUED) {
      log(`queued: ${max} commis are already at work`);
      updateRoom(room, () => ({ activity: QUEUED }), env);
    }
    await sleep(o.queueMs ?? 2000);
  }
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
    while (await place(room, env, o)) await turn(room, env, tried, o);
    await cool(room, env, o);
  } finally {
    clearInterval(beat);
    // A record must not point at a supervisor that has left: its pid will belong to something else.
    if (mine(room, env)) updateRoom(room, () => ({ supervisor: undefined }), env);
  }
}

async function turn(room: string, env: NodeJS.ProcessEnv, tried: Set<string>, o: SuperviseOpts): Promise<void> {
  // Any new turn, a follow-up included, may change the work: the approval is of the work as it was.
  const rec = updateRoom(room, () => ({ phase: 'working', activity: undefined, approval: undefined }), env);
  const { crew } = loadConfig(env, log);
  // The second review is not a Claude turn: no account is marked, nothing is retried, and a failure never fails the room.
  if (rec.brigade?.second?.next) return second(room, rec, env, o);
  let outcome: Outcome;
  try {
    outcome = await runClaude(rec, env, o.idleMs ?? crew.idleMinutes * 60_000);
  } catch (err) {
    outcome = { ok: false, kind: 'error', text: (err as Error).message };
  }
  if (!mine(room, env)) return;
  const station = rec.brigade ? stationOf(rec.brigade) : 'commis';
  let spent = outcome.spent;
  const now = outcome.spent
    ? updateRoom(room, (r) => {
        const turn = ofTurn(r, outcome.spent!);
        spent = turn.spent;
        return { ...turn.seen, spend: { ...plus(r.spend, spent), by: { ...r.spend?.by, [station]: plus(r.spend?.by[station], spent) } }, ...(outcome.ok ? { retries: undefined } : {}) };
      }, env)
    : updateRoom(room, () => (outcome.ok ? { retries: undefined } : {}), env);
  log(`turn ended: ${outcome.ok ? 'ok' : outcome.kind} ${outcome.text}${spent ? ` ($${spent.usd.toFixed(2)})` : ''}`);
  note(room, env, [...(outcome.denied ?? []).map((d): Event => ({ kind: 'denied', detail: d.tool, text: d.what ?? '' })), ...(!outcome.ok && outcome.kind === 'stalled' ? [{ kind: 'stalled' as const, detail: '', text: outcome.text }] : [])]);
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
          () => ({
            account: next.name,
            sessionId: undefined,
            ...(now.brigade ? { brigade: { ...now.brigade, sessions: {} } } : {}),
            prompt: movedPrompt(now),
            phase: 'starting',
            claudePid: undefined,
            activity: undefined,
            question: undefined,
            report: undefined,
            failure: undefined,
          }),
          env,
        );
        return;
      }
    }
  }
  if (!outcome.ok && PASSING.includes(outcome.kind) && (now.retries ?? 0) < crew.retries) {
    const n = (now.retries ?? 0) + 1;
    const wait = (o.retryMs ?? crew.retrySeconds * 1000) * 2 ** (n - 1);
    const note = `${station}: ${outcome.kind}, trying again in ${Math.round(wait / 1000)}s (${n} of ${crew.retries})`;
    say(room, { role: station, kind: 'pass', text: note }, env);
    log(note);
    // It keeps its place among the active while it waits.
    updateRoom(room, () => ({ retries: n, claudePid: undefined, activity: `${outcome.kind}, retry ${n}/${crew.retries}` }), env);
    await sleep(wait);
    if (mine(room, env)?.phase === 'working') updateRoom(room, () => ({ phase: 'starting', activity: undefined }), env);
    return;
  }
  if (!outcome.ok) {
    const failure = { kind: outcome.kind, text: outcome.text.slice(0, MAX_TEXT), ...(outcome.resetsAt !== undefined ? { resetsAt: outcome.resetsAt } : {}) };
    updateRoom(room, () => ({ phase: 'failed', failure, claudePid: undefined, activity: undefined }), env);
    if (outcome.kind !== 'stalled') note(room, env, [{ kind: 'failed', detail: outcome.kind, text: outcome.text }]);
  } else if (now.question !== undefined) {
    if (lacksDependencies(now.question)) note(room, env, [{ kind: 'asked', detail: 'no-dependencies', text: now.question }]);
    updateRoom(room, () => ({ phase: 'asking', claudePid: undefined, activity: undefined }), env);
  } else if (now.brigade) {
    // Asked at every review: it only matters if this one approves.
    const second = now.brigade.stage === 'review' && secondReviewFor(crew, now) ? snapshot(now.worktree!) : undefined;
    apply(room, now, advance(now, outcome.text, { ...crew.brigade, changed: changedFiles(now), ...(second ? { second } : {}) }), env, o);
  } else {
    // The report does not depend on Claude remembering to send one: its last message stands in.
    const text = now.report?.text ?? outcome.text.slice(0, MAX_TEXT);
    updateRoom(room, () => ({ phase: 'reported', report: { at: Date.now(), text }, claudePid: undefined, activity: undefined }), env);
  }
}

// What a brigade does with the step its station just ended: the talk, the friction log, the rules, and the report.
function apply(room: string, now: Room, step: Step, env: NodeJS.ProcessEnv, o: SuperviseOpts): void {
  say(room, { role: stationOf(now.brigade!), kind: 'pass', text: step.note }, env);
  log(step.note);
  note(room, env, step.friction ?? []);
  try {
    for (const g of step.learned ?? []) addRule(repoKey(now.worktree!), g, env);
  } catch (err) {
    // The work is done either way, and the report names the checks.
    log(`could not save the rules: ${(err as Error).message}`);
  }
  if (step.done === undefined) {
    updateRoom(room, () => ({ ...step.patch, phase: 'starting', claudePid: undefined, activity: undefined }), env);
    return;
  }
  const head = step.approved && now.worktree ? git(now.worktree, ['rev-parse', 'HEAD']) : undefined;
  if (head && !head.ok) log(`could not read the approved commit: ${head.err}`);
  const approval = head?.ok ? { approval: { head: head.out, owed: step.owed === true } } : {};
  updateRoom(room, () => ({ ...step.patch, ...approval, phase: 'reported', report: { at: Date.now(), text: step.done!.slice(0, MAX_TEXT) }, claudePid: undefined, activity: undefined }), env);
  // Its own process: waiting for CI here would stop the heartbeat.
  if (step.approved && now.improve && loadConfig(env, log).improve.auto) {
    try {
      (o.ship ?? ((r) => void detach(['improve', 'ship', r], logFile(r, env), env)))(room);
    } catch (err) {
      log(`could not start improve ship: ${(err as Error).message}`);
    }
  }
}

// One Codex call of the second review. It never fails the room: a call that cannot be made, or gives no usable
// answer, ends the review with a line in the report, and the pass's approval stands. The calls are counted in the
// record before the process starts, so that a supervisor that dies and is relinked cannot make a third.
async function second(room: string, rec: Room, env: NodeJS.ProcessEnv, o: SuperviseOpts): Promise<void> {
  const { crew } = loadConfig(env, log);
  const cfg = crew.brigade.secondReview;
  const sec = rec.brigade!.second!;
  const judging = sec.next === 'judge';
  const set = (change: (s: Second) => Partial<Second>) => updateRoom(room, (r) => ({ brigade: { ...r.brigade!, second: { ...r.brigade!.second!, ...change(r.brigade!.second!) } } }), env);
  const call = async (): Promise<CodexResult> => {
    const no = (why: string): CodexResult => ({ answer: { ok: false, why } });
    if (!secondReviewFor(crew, rec)) return no('it is turned off or not allowed for this room');
    if (judging ? sec.calls >= 2 : sec.calls >= 1) return no('the supervisor stopped during the call; it is not repeated');
    if (judging && sec.thread === undefined) return no('there is no Codex thread to continue');
    const diff = readDiff(rec);
    if (!diff.ok) return no(diff.why);
    set(() => ({ calls: judging ? 2 : 1 }));
    const prompt = judging ? judgePrompt(sec.reply ?? '', diff) : reviewPrompt(rolePrompt('inspecteur', env), rec, diff);
    return runCodex({
      cwd: rec.worktree!,
      env,
      prompt,
      ...(judging ? { thread: sec.thread } : {}),
      ...(cfg.model !== undefined ? { model: cfg.model } : {}),
      ...(cfg.effort !== undefined ? { effort: cfg.effort } : {}),
      timeoutMs: cfg.timeoutMinutes * 60_000,
      started: (pid) => updateRoom(room, () => ({ claudePid: pid }), env),
    });
  };
  let result: CodexResult;
  try {
    result = await call();
  } catch (err) {
    result = { answer: { ok: false, why: (err as Error).message } };
  }
  if (!mine(room, env)) return;
  // Codex's tokens are counted apart: the dollars of the room are Claude's.
  const now = updateRoom(room, (r) => ({ claudePid: undefined, ...(result.usage ? { brigade: { ...r.brigade!, second: { ...r.brigade!.second!, usage: { in: (r.brigade!.second!.usage?.in ?? 0) + result.usage.in, out: (r.brigade!.second!.usage?.out ?? 0) + result.usage.out } } } } : {}) }), env);
  const answer: SecondAnswer = result.answer;
  if (answer.ok && answer.objections.length > 0) say(room, { role: 'inspecteur', kind: 'say', text: `${answer.verdict}\n${answer.objections.map(spoken).join('\n')}`, model: cfg.model ?? 'codex' }, env);
  apply(room, now, afterSecond(now, answer, snapshot(now.worktree!)), env, o);
}

const spoken = (o: Objection): string => `${o.id} [${o.status}] ${o.file}${o.line === null ? '' : `:${o.line}`}: ${o.problem}\n  ${o.evidence}`;

function runClaude(rec: Room, env: NodeJS.ProcessEnv, idleMs: number): Promise<Outcome> {
  const { crew } = loadConfig(env, log);
  const self = selfCommand(env);
  // Throws if the account was removed: the commis must not fall back to some other login.
  const account = accountEnv(rec.account, childEnv(env));
  if (account.dropped.length > 0) log(`ignoring ${account.dropped.join(', ')} so that account ${rec.account} uses its own login`);
  const [cmd, ...pre] = claudeCommand(env);
  const role = rec.brigade ? roleOf(rec.brigade.stage) : undefined;
  const station = role ? crew.brigade.roles[role] : undefined;
  const model = modelOf(rec, crew);
  const plongeur = { description: 'Finds and reads files in the repository. Use it for searches and for reading across many files.', prompt: role === 'cuisinier' ? rolePrompt('plongeur', env) : '', model: crew.brigade.roles.plongeur.model, tools: ['Read', 'Grep', 'Glob'] };
  const speaker = role ?? 'commis';
  // Only the pass tries cases nobody else has seen, so only it may start the interpreter. It is told what it
  // has, or it finds out by being denied.
  const own = role === 'passe' ? (rec.runners ?? []) : [];
  const can = [...(rec.tools ?? []), ...own].map(commandOf);
  const may = role === 'passe' && can.length > 0 ? `\n\nIn this worktree you may run: ${can.join(', ')}. Use them to execute your cases, for example an inline script that imports the changed code. Any other program is denied.` : '';
  const args = [
    ...pre,
    '-p',
    ...inheritedMcp(rec.account, env),
    '--output-format', 'stream-json',
    '--verbose',
    '--permission-mode', crew.permissionMode,
    '--permission-prompts', 'none',
    ...(model ? ['--model', model] : []),
    ...(station?.effort ? ['--effort', station.effort] : []),
    ...(role ? ['--append-system-prompt', rolePrompt(role, env) + may] : []),
    ...(role === 'cuisinier' ? ['--agents', JSON.stringify({ plongeur })] : []),
    ...(role && READ_ONLY.includes(role) ? ['--disallowedTools', 'Edit', 'Write', 'NotebookEdit'] : []),
    ...(rec.sessionId ? ['--resume', rec.sessionId] : []),
    '--allowedTools', `Bash(${self} crew ask:*)`, `Bash(${self} crew report:*)`, ...crew.allowedTools, ...(rec.tools ?? []), ...own,
  ];
  const message = rec.prompt ?? rec.brief ?? '';
  // The session of a turn that failed may or may not have kept what it was told.
  const prompt = rec.retries && rec.sessionId ? `The last turn stopped on a passing error before it finished. Carry on from where it was. This is the message it was given, in case it was lost:\n\n${message}` : message;
  const reader = turnReader();
  return new Promise((done, fail) => {
    const child = spawn(cmd!, args, { cwd: rec.worktree, env: { ...account.env, MAITRE_CLI_ROOM: rec.room, ...(role ? { MAITRE_CLI_ROLE: role } : {}) }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    child.on('error', (err) => {
      clearTimeout(idle);
      fail(err);
    });
    // First of all: Claude waits only a few seconds for its prompt, and the write below can wait for a lock.
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    if (child.pid !== undefined) updateRoom(rec.room, () => ({ claudePid: child.pid }), env);
    let rest = '';
    let stderr = '';
    let activity: string | undefined;
    let stalled = false;
    let idle: NodeJS.Timeout | undefined;
    const heard = () => {
      clearTimeout(idle);
      if (idleMs > 0)
        idle = setTimeout(() => {
          stalled = true;
          log(`no output for ${Math.round(idleMs / 60_000)} minutes: stopping claude (pid ${child.pid})`);
          if (child.pid !== undefined) killTree(child.pid);
        }, idleMs);
    };
    heard();
    const line = (l: string) => {
      const seen = reader.feed(l);
      if (seen.sessionId) {
        const id = seen.sessionId;
        updateRoom(rec.room, (r) => ({ sessionId: id, ...(r.brigade && role ? { brigade: { ...r.brigade, sessions: { ...r.brigade.sessions, [role]: id } } } : {}) }), env);
      }
      const who = seen.sub ? 'plongeur' : speaker;
      if (seen.said) say(rec.room, { role: who, kind: 'say', text: seen.said, ...(model && !seen.sub ? { model } : {}) }, env);
      if (seen.tool) say(rec.room, { role: who, kind: 'tool', text: seen.tool }, env);
      if (seen.activity && seen.activity !== activity) {
        activity = seen.activity;
        updateRoom(rec.room, () => ({ activity }), env);
      }
    };
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      heard();
      const lines = (rest + d).split('\n');
      rest = lines.pop()!;
      lines.forEach(line);
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr = (stderr + d).slice(-2000);
      process.stderr.write(d);
    });
    child.on('close', (code) => {
      clearTimeout(idle);
      line(rest);
      if (stalled) return done({ ok: false, kind: 'stalled', text: `Claude printed nothing for ${Math.round(idleMs / 60_000)} minutes and was stopped` });
      const outcome = reader.outcome(code);
      // On a busy machine Claude can give up waiting for its prompt after three seconds, although the prompt was
      // written the moment it started. Nothing ran, so the turn is worth starting again.
      if (!outcome.ok && outcome.kind === 'error' && /no stdin data received/i.test(stderr)) return done({ ok: false, kind: 'stalled', text: 'Claude started too slowly to read its prompt and gave up before running' });
      done(!outcome.ok && outcome.kind === 'error' && stderr.trim() ? { ...outcome, text: `${outcome.text}: ${stderr.trim()}` } : outcome);
    });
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
