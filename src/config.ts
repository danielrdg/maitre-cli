// config.json. A bad value falls back to the default with a warning; a file that is not JSON is never rewritten.
import { join } from 'node:path';
import { dirs } from './paths.js';
import { validName } from './names.js';
import { readJson } from './store.js';

export interface Account {
  name: string;
  // A Claude Code config directory; the default is <config>/accounts/<name>.
  dir?: string;
  // The login you already have: CLAUDE_CONFIG_DIR is left unset.
  current?: boolean;
}

export interface Config {
  // In failover order.
  accounts: Account[];
  active?: string;
  failover: { enabled: boolean; retryMinutes: number };
  crew: { coolMinutes: number; permissionMode: string; allowedTools: string[]; model?: string };
  statusLine: boolean;
}

const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'];
export const DEFAULTS: Config = {
  accounts: [],
  failover: { enabled: true, retryMinutes: 60 },
  crew: { coolMinutes: 10, permissionMode: 'acceptEdits', allowedTools: ['Bash(git add:*)', 'Bash(git commit:*)'] },
  statusLine: true,
};

export const configFile = (env: NodeJS.ProcessEnv = process.env): string => join(dirs(env).config, 'config.json');

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function parseConfig(raw: unknown): { config: Config; warnings: string[] } {
  const warnings: string[] = [];
  const config: Config = structuredClone(DEFAULTS);
  if (raw === undefined) return { config, warnings };
  if (!isObject(raw)) return { config, warnings: ['config.json is not an object; using the defaults'] };
  const take = <T>(v: unknown, ok: (v: unknown) => boolean, name: string, set: (v: T) => void) => {
    if (v === undefined) return;
    if (ok(v)) set(v as T);
    else warnings.push(`config.json: ignoring invalid ${name}`);
  };
  take<Record<string, unknown>>(raw.crew, isObject, 'crew', (crew) => {
    take<number>(crew.coolMinutes, (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0, 'crew.coolMinutes', (v) => (config.crew.coolMinutes = v));
    take<string>(crew.permissionMode, (v) => PERMISSION_MODES.includes(v as string), 'crew.permissionMode', (v) => (config.crew.permissionMode = v));
    take<string[]>(crew.allowedTools, (v) => Array.isArray(v) && v.every((t) => typeof t === 'string' && !t.startsWith('-')), 'crew.allowedTools', (v) => (config.crew.allowedTools = v));
    take<string>(crew.model, (v) => typeof v === 'string' && v !== '' && !v.startsWith('-'), 'crew.model', (v) => (config.crew.model = v));
  });
  take<unknown[]>(raw.accounts, Array.isArray, 'accounts', (list) => {
    for (const a of list) {
      const ok =
        isObject(a) &&
        typeof a.name === 'string' &&
        validName(a.name) &&
        (a.dir === undefined || (typeof a.dir === 'string' && a.dir !== '')) &&
        !config.accounts.some((x) => x.name === a.name);
      if (ok) config.accounts.push({ name: a.name as string, ...(typeof a.dir === 'string' ? { dir: a.dir } : {}), ...(a.current === true ? { current: true } : {}) });
      else warnings.push(`config.json: ignoring an invalid or repeated account: ${JSON.stringify(a)}`);
    }
  });
  take<string>(raw.active, (v) => config.accounts.some((a) => a.name === v), 'active (it names no account)', (v) => (config.active = v));
  take<Record<string, unknown>>(raw.failover, isObject, 'failover', (f) => {
    take<boolean>(f.enabled, (v) => typeof v === 'boolean', 'failover.enabled', (v) => (config.failover.enabled = v));
    take<number>(f.retryMinutes, (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, 'failover.retryMinutes', (v) => (config.failover.retryMinutes = v));
  });
  take<boolean>(raw.statusLine, (v) => typeof v === 'boolean', 'statusLine', (v) => (config.statusLine = v));
  return { config, warnings };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, warn: (w: string) => void = (w) => process.stderr.write(`maitre-cli: ${w}\n`)): Config {
  let raw: unknown;
  try {
    raw = readJson(configFile(env));
  } catch (err) {
    warn(`could not read ${configFile(env)} (${(err as Error).message}); using the defaults`);
    return structuredClone(DEFAULTS);
  }
  const { config, warnings } = parseConfig(raw);
  warnings.forEach(warn);
  return config;
}
