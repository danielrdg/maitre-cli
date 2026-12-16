// The second review: one `codex exec` call to read the diff of approved work, and one `codex exec resume` to judge
// the reply. Everything that reaches the Codex CLI, and everything that comes back from it, is in this file.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Objection, SecondAnswer } from './brigade.js';
import type { Config } from './config.js';
import { findOnPath, killTree } from './proc.js';
import type { Room } from './rooms.js';
import { repoKey } from './rules.js';
import { clean } from './theme.js';

// Read from `codex exec --help` of version 0.161.0 by someone else. Not confirmed here: this machine could not run
// codex. If a flag is wrong, this is the one place to change. The read-only sandbox and no approvals are the point.
export const CODEX_FLAGS = ['-s', 'read-only', '--json', '--ignore-user-config', '--ignore-rules', '--disable', 'hooks'];

// Not confirmed either: that the options go before `resume`, that `-c model_reasoning_effort` is the way to set the
// effort, and that `-` reads the prompt from stdin.
export function codexArgs(o: { schema: string; out: string; model?: string; effort?: string; thread?: string }): string[] {
  if (o.thread !== undefined && !/^[A-Za-z0-9_-]{1,100}$/.test(o.thread)) throw new Error('the Codex thread id is not one that can be resumed');
  return [
    'exec',
    ...CODEX_FLAGS,
    ...(o.model !== undefined ? ['-m', o.model] : []),
    ...(o.effort !== undefined ? ['-c', `model_reasoning_effort="${o.effort}"`] : []),
    '--output-schema', o.schema,
    '-o', o.out,
    ...(o.thread !== undefined ? ['resume', o.thread] : []),
    '-',
  ];
}

// What Codex may see of this machine. The Claude login, API keys and the room's own variables stay out; its own
// login is found in CODEX_HOME or under HOME.
export const CODEX_ENV_KEYS = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'CODEX_HOME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'SSL_CERT_FILE'];
export const codexEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(CODEX_ENV_KEYS.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));

// The argv that starts Codex. MAITRE_CLI_CODEX overrides it: a path, or a JSON array such as ["node","fake-codex.mjs"].
// On Windows only codex.exe is looked for: a .cmd shim needs a shell, and Codex then counts as not found.
export function codexCommand(env: NodeJS.ProcessEnv = process.env): string[] | undefined {
  const over = env.MAITRE_CLI_CODEX;
  if (over) {
    if (!over.startsWith('[')) return [over];
    const argv: unknown = JSON.parse(over);
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === 'string')) throw new Error('MAITRE_CLI_CODEX must be a path or a JSON array of strings');
    return argv as string[];
  }
  const found = findOnPath([process.platform === 'win32' ? 'codex.exe' : 'codex'], env);
  return found ? [found] : undefined;
}

// Whether this room gets a second review: on, listed, and not an improvement. An improvement's brief carries samples
// from other repositories, which must not leave the machine.
export function secondReviewFor(crew: Config['crew'], r: Room): boolean {
  const s = crew.brigade.secondReview;
  if (!s.enabled || r.improve !== undefined || r.worktree === undefined) return false;
  try {
    return s.repos.includes(repoKey(r.worktree));
  } catch {
    return false;
  }
}

// ---- what is sent ---------------------------------------------------------------------------------------

const MAX_DIFF = 200_000;

export type Diff = { ok: true; text: string; cut: boolean } | { ok: false; why: string };

// Committed work only: the diff against the commit the commis started from.
export function readDiff(r: Room): Diff {
  if (!r.worktree || !r.base) return { ok: false, why: 'the diff could not be read' };
  const d = spawnSync('git', ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', `${r.base}...HEAD`], { cwd: r.worktree, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  if (d.error || d.status !== 0) return { ok: false, why: 'the diff could not be read' };
  if (d.stdout.trim() === '') return { ok: false, why: 'there is no change to review' };
  return { ok: true, text: d.stdout.slice(0, MAX_DIFF), cut: d.stdout.length > MAX_DIFF };
}

const diffBlock = (d: { text: string; cut: boolean }) => `${d.cut ? `The diff was cut at ${MAX_DIFF} characters.\n` : ''}\`\`\`diff\n${d.text}\n\`\`\``;

// The task as the user wrote it, without the instructions of the brief that are for a commis.
const taskOf = (brief: string | undefined): string => {
  const at = (brief ?? '').indexOf('\nTask:\n');
  return at < 0 ? (brief ?? '') : brief!.slice(at + 7);
};

// Codex cannot run anything on some machines, so it gets the task, the plan and the diff as text.
export const reviewPrompt = (role: string, r: Room, d: { text: string; cut: boolean }): string => `${role}\n\nThe task:\n${taskOf(r.brief)}\n\nThe plan:\n${r.brigade?.plan ?? '(none)'}\n\nThe diff of the work:\n${diffBlock(d)}\n`;

export const judgePrompt = (reply: string, d: { text: string; cut: boolean }): string =>
  `The author answered your objections. For each objection id you raised, give its final status: "fixed" if the diff below fixes it, "withdrawn" if the author showed that it is wrong or outside the task, "open" if it still stands. Answer with the same JSON as before, with every id.\n\nThe author's reply:\n${reply}\n\nThe diff of the work now:\n${diffBlock(d)}\n`;

// ---- what comes back ------------------------------------------------------------------------------------

// The schema is a request, not a guarantee: parseAnswer checks everything again.
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'objections'],
  properties: {
    verdict: { type: 'string', enum: ['APPROVED', 'CHANGES', 'UNABLE'] },
    objections: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'file', 'line', 'problem', 'evidence', 'status'],
        properties: {
          id: { type: 'string' },
          file: { type: 'string' },
          line: { type: ['integer', 'null'] },
          problem: { type: 'string' },
          evidence: { type: 'string' },
          status: { type: 'string', enum: ['open', 'fixed', 'withdrawn'] },
        },
      },
    },
  },
};

const MAX_OBJECTIONS = 10;
const STATUSES = ['open', 'fixed', 'withdrawn'];

const invalid = (why: string): SecondAnswer => ({ ok: false, why: `the answer was not valid: ${why}` });

export function parseAnswer(text: string): SecondAnswer {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return invalid('it is not JSON');
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return invalid('it is not an object');
  const a = raw as Record<string, unknown>;
  if (a.verdict !== 'APPROVED' && a.verdict !== 'CHANGES' && a.verdict !== 'UNABLE') return invalid('the verdict is not one of the three');
  if (!Array.isArray(a.objections)) return invalid('there is no list of objections');
  const objections: Objection[] = [];
  for (const [i, x] of a.objections.slice(0, MAX_OBJECTIONS).entries()) {
    const o = (x !== null && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : undefined);
    const id = typeof o.id === 'string' && /^[A-Za-z0-9_.-]{1,16}$/.test(o.id) ? o.id : undefined;
    const file = text(o.file, 200);
    const problem = text(o.problem, 2000);
    const evidence = text(o.evidence, 2000);
    const line = o.line === null || (typeof o.line === 'number' && Number.isInteger(o.line) && o.line >= 0) ? (o.line as number | null) : undefined;
    const status = STATUSES.includes(o.status as string) ? (o.status as Objection['status']) : undefined;
    if (id === undefined || file === undefined || problem === undefined || evidence === undefined || line === undefined || status === undefined) return invalid(`objection ${i + 1} is malformed`);
    if (objections.some((p) => p.id === id)) return invalid(`the id ${id} is repeated`);
    objections.push({ id, file, line, problem, evidence, status });
  }
  if (a.verdict === 'CHANGES' && objections.length === 0) return invalid('CHANGES with no objection');
  return { ok: true, verdict: a.verdict, objections, dropped: Math.max(0, a.objections.length - MAX_OBJECTIONS) };
}

// What `--json` prints, one event a line. The shapes are not confirmed: anything else is ignored.
export interface Events {
  thread?: string;
  usage?: { in: number; out: number };
  error?: string;
}

export function readEvents(lines: string[]): Events {
  const out: Events = {};
  for (const l of lines) {
    let e: Record<string, unknown>;
    try {
      const v: unknown = JSON.parse(l);
      if (v === null || typeof v !== 'object' || Array.isArray(v)) continue;
      e = v as Record<string, unknown>;
    } catch {
      continue;
    }
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    if (e.type === 'thread.started' && typeof e.thread_id === 'string') out.thread = e.thread_id;
    if (e.type === 'turn.completed' && e.usage !== null && typeof e.usage === 'object') {
      const u = e.usage as Record<string, unknown>;
      out.usage = { in: (out.usage?.in ?? 0) + num(u.input_tokens), out: (out.usage?.out ?? 0) + num(u.output_tokens) };
    }
    if (e.type === 'error' && typeof e.message === 'string') out.error = e.message;
    if (e.type === 'turn.failed' && e.error !== null && typeof e.error === 'object' && typeof (e.error as Record<string, unknown>).message === 'string') out.error = (e.error as { message: string }).message;
  }
  return out;
}

// ---- the call -------------------------------------------------------------------------------------------

export interface CodexResult {
  answer: SecondAnswer;
  usage?: { in: number; out: number };
}

export interface CodexCall {
  cwd: string;
  env: NodeJS.ProcessEnv;
  prompt: string;
  thread?: string;
  model?: string;
  effort?: string;
  timeoutMs: number;
  // Called with the pid, so that the room can name the process that archive --discard must stop.
  started?: (pid: number) => void;
}

const minutes = (ms: number) => Number((ms / 60_000).toFixed(2));

// A failure comes back as a reason, never as an exception, and never as an approval.
export async function runCodex(c: CodexCall): Promise<CodexResult> {
  const cmd = codexCommand(c.env);
  if (!cmd) return { answer: { ok: false, why: 'codex was not found' } };
  const dir = mkdtempSync(join(tmpdir(), 'maitre-cli-codex-'));
  try {
    const schema = join(dir, 'schema.json');
    const out = join(dir, 'answer.json');
    writeFileSync(schema, JSON.stringify(SCHEMA));
    const args = [...cmd.slice(1), ...codexArgs({ schema, out, ...(c.model !== undefined ? { model: c.model } : {}), ...(c.effort !== undefined ? { effort: c.effort } : {}), ...(c.thread !== undefined ? { thread: c.thread } : {}) })];
    return await new Promise<CodexResult>((done) => {
      const lines: string[] = [];
      let rest = '';
      let stderr = '';
      let over = false;
      const child = spawn(cmd[0]!, args, { cwd: c.cwd, env: codexEnv(c.env), stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
      const finish = (answer: SecondAnswer) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        const events = readEvents(rest ? [...lines, rest] : lines);
        done({ answer: answer.ok && events.thread !== undefined ? { ...answer, thread: events.thread } : answer, ...(events.usage ? { usage: events.usage } : {}) });
      };
      const timer = setTimeout(() => {
        finish({ ok: false, why: `timed out after ${minutes(c.timeoutMs)} minutes` });
        const pid = child.pid;
        if (pid === undefined) return;
        killTree(pid);
        child.stdout.destroy();
        child.stderr.destroy();
        // A process that ignores SIGTERM is stopped for good two seconds later, with its group.
        if (process.platform !== 'win32')
          setTimeout(() => {
            try {
              process.kill(-pid, 'SIGKILL');
            } catch {
              // Already gone.
            }
          }, 2000).unref();
      }, c.timeoutMs);
      child.on('error', (err) => finish({ ok: false, why: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'codex was not found' : `codex could not start: ${clean(err.message).slice(0, 200)}` }));
      child.stdin.on('error', () => {});
      child.stdin.end(c.prompt);
      if (child.pid !== undefined) c.started?.(child.pid);
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        const all = (rest + d).split('\n');
        rest = all.pop()!;
        lines.push(...all);
      });
      child.stderr.setEncoding('utf8').on('data', (d: string) => {
        stderr = (stderr + d).slice(-2000);
      });
      child.on('close', (code) => {
        if (over) return;
        if (code !== 0) {
          const why = readEvents(rest ? [...lines, rest] : lines).error ?? stderr.trim().split('\n').at(-1) ?? '';
          return finish({ ok: false, why: `codex exited with code ${code}${why ? `: ${clean(why).slice(0, 200)}` : ''}` });
        }
        let text = '';
        try {
          text = readFileSync(out, 'utf8');
        } catch {
          // No answer file.
        }
        finish(text.trim() === '' ? { ok: false, why: 'codex gave no answer' } : parseAnswer(text));
      });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
