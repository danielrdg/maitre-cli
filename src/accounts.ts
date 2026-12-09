// An account is a Claude Code config directory, chosen with CLAUDE_CONFIG_DIR when Claude starts. When one
// runs out of usage or credits it is marked until it recovers, and new work goes to the next in line.
import { join, resolve } from 'node:path';
import { configFile, isObject, loadConfig, type Account, type Config } from './config.js';
import { dirs } from './paths.js';
import { assertName } from './rooms.js';
import { readJson, withLock, writeJson } from './store.js';

export interface Mark {
  kind: 'usage' | 'credits';
  until: number;
  text: string;
}
export type Marks = Record<string, Mark>;

const marksFile = (env: NodeJS.ProcessEnv) => join(dirs(env).state, 'accounts.json');

export function marks(env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): Marks {
  const raw = readJson(marksFile(env));
  if (!isObject(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Marks).filter(([, m]) => typeof m?.until === 'number' && m.until > now));
}

function changeMarks(env: NodeJS.ProcessEnv, change: (m: Marks) => void): void {
  const file = marksFile(env);
  withLock(file, () => {
    const all = marks(env);
    change(all);
    writeJson(file, all);
  });
}

// Without a reset time from Claude (credits have none) the account is tried again after retryMinutes.
export function markExhausted(name: string, o: { kind: Mark['kind']; text: string; resetsAt?: number }, env: NodeJS.ProcessEnv = process.env): Mark {
  const now = Date.now();
  const until = o.resetsAt !== undefined && o.resetsAt > now ? o.resetsAt : now + loadConfig(env).failover.retryMinutes * 60_000;
  const mark: Mark = { kind: o.kind, until, text: o.text.slice(0, 300) };
  changeMarks(env, (m) => (m[name] = mark));
  return mark;
}

export const clearMark = (name: string, env: NodeJS.ProcessEnv = process.env): void => {
  if (marks(env)[name]) changeMarks(env, (m) => delete m[name]);
};

export function describeMark(m: Mark, now: number = Date.now()): string {
  const at = new Date(m.until);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const day = at.toDateString() === new Date(now).toDateString() ? '' : ` on ${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  return `${m.kind === 'usage' ? 'out of usage' : 'out of credits'}, back at ${time}${day}`;
}

export function getAccount(config: Config, name: string): Account {
  const a = config.accounts.find((x) => x.name === name);
  if (!a) throw new Error(`no account named ${name}; see maitre-cli account list`);
  return a;
}

// The active account first, then the order in config.json.
export function priority(config: Config): Account[] {
  const active = config.accounts.find((a) => a.name === config.active);
  return active ? [active, ...config.accounts.filter((a) => a !== active)] : config.accounts;
}

// The account new work goes to; undefined when none is configured. It throws rather than guess.
export function pickAccount(config: Config, exhausted: Marks): Account | undefined {
  const line = priority(config);
  if (line.length === 0) return undefined;
  const usable = config.failover.enabled ? line : line.slice(0, 1);
  const found = usable.find((a) => !exhausted[a.name]);
  if (found) return found;
  const why = usable.map((a) => `${a.name} is ${describeMark(exhausted[a.name]!)}`).join('; ');
  throw new Error(`no account to use: ${why}${config.failover.enabled ? '' : ' (failover is off)'}. maitre-cli account reset <name> clears a mark`);
}

export const accountDir = (a: Account, env: NodeJS.ProcessEnv = process.env): string | undefined => (a.current ? undefined : (a.dir ?? join(dirs(env).config, 'accounts', a.name)));

// Credentials in the environment beat the login in the config directory, so work would silently go to them.
const OVERRIDES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];

export function accountEnv(name: string | undefined, env: NodeJS.ProcessEnv): { env: NodeJS.ProcessEnv; dropped: string[] } {
  if (name === undefined) return { env, dropped: [] };
  const dir = accountDir(getAccount(loadConfig(env), name), env);
  const out = { ...env };
  delete out.CLAUDE_CONFIG_DIR;
  if (dir === undefined) return { env: out, dropped: [] };
  const dropped = OVERRIDES.filter((k) => out[k]);
  for (const k of dropped) delete out[k];
  out.CLAUDE_CONFIG_DIR = dir;
  return { env: out, dropped };
}

// ---- config.json ----------------------------------------------------------------------------------------

// Changes the file in place and keeps the keys this version does not know.
function editConfig(env: NodeJS.ProcessEnv, edit: (raw: Record<string, unknown>, config: Config) => void): void {
  const file = configFile(env);
  withLock(file, () => {
    let raw: unknown;
    try {
      raw = readJson(file) ?? {};
    } catch (err) {
      throw new Error(`${file} is not valid JSON (${(err as Error).message}); fix it first`);
    }
    if (!isObject(raw)) throw new Error(`${file} is not a JSON object; fix it first`);
    edit(raw, loadConfig(env, () => {}));
    writeJson(file, raw);
  });
}

export function addAccount(name: string, o: { dir?: string; current?: boolean }, env: NodeJS.ProcessEnv = process.env): void {
  assertName(name);
  if (o.dir && o.current) throw new Error('give --dir or --current, not both');
  // "The login you have now" in a shell that exports CLAUDE_CONFIG_DIR is that directory, not ~/.claude.
  if (o.current && env.CLAUDE_CONFIG_DIR) o = { dir: env.CLAUDE_CONFIG_DIR };
  editConfig(env, (raw, config) => {
    if (config.accounts.some((a) => a.name === name)) throw new Error(`account ${name} already exists`);
    const entry = { name, ...(o.dir ? { dir: resolve(o.dir) } : {}), ...(o.current ? { current: true } : {}) };
    raw.accounts = [...config.accounts, entry];
    if (config.accounts.length === 0) raw.active = name;
  });
}

export function removeAccount(name: string, env: NodeJS.ProcessEnv = process.env): void {
  editConfig(env, (raw, config) => {
    getAccount(config, name);
    raw.accounts = config.accounts.filter((a) => a.name !== name);
    if (config.active === name) delete raw.active;
  });
  clearMark(name, env);
}

export function useAccount(name: string, env: NodeJS.ProcessEnv = process.env): void {
  editConfig(env, (raw, config) => {
    getAccount(config, name);
    raw.active = name;
  });
}
