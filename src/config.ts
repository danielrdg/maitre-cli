// config.json. A bad value falls back to the default with a warning; a file that is not JSON is never rewritten.
import { join } from 'node:path';
import { ROLES } from './brigade.js';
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
  crew: {
    coolMinutes: number;
    permissionMode: string;
    allowedTools: string[];
    model?: string;
    // Let a commis run the test command its repository declares.
    detectTests: boolean;
    // Let the pass of a brigade start the repository's interpreter (node, python, go run, cargo run) for its own cases.
    detectRunners: boolean;
    // How many commis run Claude at the same time; the rest wait their turn. 0 is no limit.
    maxActive: number;
    // A turn that prints nothing for this long is stopped. 0 never stops one.
    idleMinutes: number;
    // How often a turn is started again after a 429, a server error or a stall, and the first wait; it doubles.
    retries: number;
    retrySeconds: number;
    // Keep the local branch of an archived commis even when its commits are all somewhere else too.
    keepBranches: boolean;
    // Records, talk and logs of a room archived longer ago than this are removed. 0 keeps them for ever.
    keepDays: number;
    // rounds: how many reviews before the work is reported as not approved.
    brigade: {
      enabled: boolean;
      rounds: number;
      planReview: boolean;
      roles: Record<(typeof ROLES)[number], { model: string; effort?: string }>;
      // A second review of approved work by the Codex CLI. It sends the diff to OpenAI, so it runs only for the
      // repositories listed here, each named as repoKey names it ("owner/name" of its origin remote).
      secondReview: { enabled: boolean; repos: string[]; model?: string; effort?: string; timeoutMinutes: number };
    };
  };
  statusLine: boolean;
  // Tell the chef session what its crew reported or asked since its last message.
  news: boolean;
  improve: {
    // Let `improve ship` merge a pull request by itself when every gate holds. Off: it opens the pull request and stops.
    merge: boolean;
    // Let a chef session start an improvement by itself, and the supervisor ship one when it is approved.
    auto: boolean;
    // How many times a group must have happened before auto starts a fix for it.
    threshold: number;
    // The most improvements started in seven days, because each costs several sessions.
    weekly: number;
  };
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'];
export const DEFAULTS: Config = {
  accounts: [],
  failover: { enabled: true, retryMinutes: 60 },
  crew: {
    coolMinutes: 10,
    permissionMode: 'acceptEdits',
    allowedTools: ['Bash(git add:*)', 'Bash(git commit:*)'],
    detectTests: true,
    detectRunners: true,
    maxActive: 4,
    idleMinutes: 20,
    retries: 3,
    retrySeconds: 30,
    keepBranches: false,
    keepDays: 30,
    brigade: {
      enabled: true,
      rounds: 3,
      planReview: true,
      roles: { 'sous-chef': { model: 'opus', effort: 'high' }, cuisinier: { model: 'sonnet' }, passe: { model: 'fable', effort: 'high' }, plongeur: { model: 'haiku' } },
      secondReview: { enabled: false, repos: [], timeoutMinutes: 10 },
    },
  },
  statusLine: true,
  news: true,
  improve: { merge: false, auto: false, threshold: 3, weekly: 1 },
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
  const model = (v: unknown) => typeof v === 'string' && v !== '' && !v.startsWith('-');
  take<Record<string, unknown>>(raw.crew, isObject, 'crew', (crew) => {
    take<number>(crew.coolMinutes, (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0, 'crew.coolMinutes', (v) => (config.crew.coolMinutes = v));
    take<string>(crew.permissionMode, (v) => PERMISSION_MODES.includes(v as string), 'crew.permissionMode', (v) => (config.crew.permissionMode = v));
    take<string[]>(crew.allowedTools, (v) => Array.isArray(v) && v.every((t) => typeof t === 'string' && !t.startsWith('-')), 'crew.allowedTools', (v) => (config.crew.allowedTools = v));
    take<string>(crew.model, model, 'crew.model', (v) => (config.crew.model = v));
    take<boolean>(crew.keepBranches, (v) => typeof v === 'boolean', 'crew.keepBranches', (v) => (config.crew.keepBranches = v));
    take<number>(crew.keepDays, (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0, 'crew.keepDays', (v) => (config.crew.keepDays = v));
    take<boolean>(crew.detectTests, (v) => typeof v === 'boolean', 'crew.detectTests', (v) => (config.crew.detectTests = v));
    take<boolean>(crew.detectRunners, (v) => typeof v === 'boolean', 'crew.detectRunners', (v) => (config.crew.detectRunners = v));
    const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100;
    take<number>(crew.maxActive, count, 'crew.maxActive', (v) => (config.crew.maxActive = v));
    take<number>(crew.retries, count, 'crew.retries', (v) => (config.crew.retries = v));
    take<number>(crew.idleMinutes, (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0, 'crew.idleMinutes', (v) => (config.crew.idleMinutes = v));
    take<number>(crew.retrySeconds, (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, 'crew.retrySeconds', (v) => (config.crew.retrySeconds = v));
    take<Record<string, unknown>>(crew.brigade, isObject, 'crew.brigade', (b) => {
      const to = config.crew.brigade;
      take<boolean>(b.enabled, (v) => typeof v === 'boolean', 'crew.brigade.enabled', (v) => (to.enabled = v));
      take<boolean>(b.planReview, (v) => typeof v === 'boolean', 'crew.brigade.planReview', (v) => (to.planReview = v));
      take<number>(b.rounds, (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10, 'crew.brigade.rounds', (v) => (to.rounds = v));
      take<Record<string, unknown>>(b.roles, isObject, 'crew.brigade.roles', (roles) => {
        for (const role of ROLES) {
          take<Record<string, unknown>>(roles[role], isObject, `crew.brigade.roles.${role}`, (r) => {
            take<string>(r.model, model, `crew.brigade.roles.${role}.model`, (v) => (to.roles[role] = { ...to.roles[role], model: v }));
            take<string>(r.effort, (v) => EFFORTS.includes(v as string), `crew.brigade.roles.${role}.effort`, (v) => (to.roles[role] = { ...to.roles[role], effort: v }));
          });
        }
      });
      take<Record<string, unknown>>(b.secondReview, isObject, 'crew.brigade.secondReview', (s) => {
        const sr = to.secondReview;
        take<boolean>(s.enabled, (v) => typeof v === 'boolean', 'crew.brigade.secondReview.enabled', (v) => (sr.enabled = v));
        take<string[]>(s.repos, (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== ''), 'crew.brigade.secondReview.repos', (v) => (sr.repos = v));
        take<string>(s.model, model, 'crew.brigade.secondReview.model', (v) => (sr.model = v));
        take<string>(s.effort, (v) => typeof v === 'string' && /^[a-z]+$/.test(v), 'crew.brigade.secondReview.effort', (v) => (sr.effort = v));
        take<number>(s.timeoutMinutes, (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 120, 'crew.brigade.secondReview.timeoutMinutes', (v) => (sr.timeoutMinutes = v));
      });
    });
  });
  const sr = config.crew.brigade.secondReview;
  if (sr.enabled && sr.repos.length === 0) warnings.push('crew.brigade.secondReview is enabled but lists no repository, so it runs nowhere');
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
  take<boolean>(raw.news, (v) => typeof v === 'boolean', 'news', (v) => (config.news = v));
  take<Record<string, unknown>>(raw.improve, isObject, 'improve', (i) => {
    take<boolean>(i.merge, (v) => typeof v === 'boolean', 'improve.merge', (v) => (config.improve.merge = v));
    take<boolean>(i.auto, (v) => typeof v === 'boolean', 'improve.auto', (v) => (config.improve.auto = v));
    const within = (min: number, max: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
    take<number>(i.threshold, within(1, 1000), 'improve.threshold', (v) => (config.improve.threshold = v));
    take<number>(i.weekly, within(0, 100), 'improve.weekly', (v) => (config.improve.weekly = v));
  });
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
