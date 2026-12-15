// Where maitre-cli itself got in the way, recorded by code and never by a model. The log may hold text from
// private repositories, so it stays in the state directory: only `publicSig` and the count ever leave.
import { join } from 'node:path';
import { isObject, loadConfig } from './config.js';
import { dirs } from './paths.js';
import { readRoom } from './rooms.js';
import { readJson, withLock, writeJson } from './store.js';

export type FrictionKind = 'failed' | 'stalled' | 'not-approved' | 'guards-owed' | 'denied' | 'asked';

// `detail` is a closed word (the failure kind, the tool, why guards were owed); `text` is what was said.
export interface Event {
  kind: FrictionKind;
  detail: string;
  text: string;
}

export interface Group {
  sig: string;
  kind: FrictionKind;
  count: number;
  first: number;
  last: number;
  // The latest ones.
  rooms: string[];
  sample: string;
}

// An improvement started for a group. `starting` is a reservation, made before the brigade exists.
export interface Try {
  sig: string;
  room: string;
  branch: string;
  // The commit the pass approved and that was pushed.
  head?: string;
  at: number;
  state: 'starting' | 'running';
  pr?: number;
  mergedAt?: number;
  result?: string;
}

export interface Friction {
  groups: Record<string, Group>;
  tries: Try[];
}

const MAX_GROUPS = 200;
const MAX_TRIES = 100;
const MAX_ROOMS = 20;
const MAX_SAMPLE = 200;
const MAX_SIG_TEXT = 60;
// Usage limits, credits and sign-in are the user's accounts, not defects of maitre-cli.
const NOT_OURS = ['usage', 'credits', 'auth'];

const file = (env: NodeJS.ProcessEnv) => join(dirs(env).state, 'friction.json');
const tidy = (s: string) => s.replace(/[\s\p{Cc}]+/gu, ' ').trim();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The same defect must give the same signature whatever the path, id, number, time or name was.
export function normalize(text: string, names: string[] = []): string {
  let t = (text.split('\n').find((l) => l.trim() !== '') ?? '').toLowerCase();
  t = t.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/g, '<url>');
  t = t.replace(/(?<![\w<])[a-z]:[\\/][^\s'"`;,)]*|(?<![\w<])(?:~|\.{0,2})(?:\/[^\s'"`;,)]+)+|[\w.@-]+(?:[/\\][\w.@-]+)+/g, '<path>');
  t = t.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, '<id>');
  for (const n of names.map((x) => x.toLowerCase()).filter((x) => x.length >= 2).sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`(?<![\\w-])${escape(n)}(?![\\w-])`, 'g'), '<name>');
  t = t.replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/g, '<id>').replace(/\d+(?:[:.,]\d+)*/g, '<n>');
  return t.replace(/\s+/g, ' ').trim().slice(0, MAX_SIG_TEXT);
}

// A command line gives its program or nothing. `failed` and `stalled` carry masked text of the error, which may
// still say something private: outside this machine use `publicSig`.
export function signature(e: Event, names: string[] = []): string {
  switch (e.kind) {
    case 'failed':
      return `failed:${e.detail}:${normalize(e.text, names)}`;
    case 'stalled':
      return `stalled:${normalize(e.text, names)}`;
    case 'denied': {
      const tool = e.detail.startsWith('mcp__') ? 'mcp' : /^[A-Za-z]{1,30}$/.test(e.detail) ? e.detail : 'tool';
      const program = tool === 'Bash' ? tidy(e.text).split(' ')[0] : undefined;
      return program && /^[a-z0-9._-]+$/i.test(program) ? `denied:${tool}:${program.toLowerCase()}` : `denied:${tool}`;
    }
    default:
      return `${e.kind}${e.detail ? `:${e.detail}` : ''}`;
  }
}

// The part of a signature made of closed words, for a commit or a pull request that others can read.
export const publicSig = (sig: string): string => /^(?:failed:[^:]*|stalled)(?=:)/.exec(sig)?.[0] ?? sig;

// A commis that stops to ask because its worktree has no installed dependencies.
export const lacksDependencies = (question: string): boolean =>
  /\b(?:npm|pnpm|yarn)\s+(?:ci|install)\b|node_modules|\b(?:not|never)\s+(?:been\s+)?installed\b|\b(?:missing|without|no)\b.{0,30}\bdependenc/i.test(question);

const isGroup = (g: unknown): g is Group =>
  isObject(g) && typeof g.sig === 'string' && typeof g.kind === 'string' && typeof g.sample === 'string' && [g.count, g.first, g.last].every((n) => typeof n === 'number') && Array.isArray(g.rooms) && g.rooms.every((r) => typeof r === 'string');
const isTry = (t: unknown): t is Try => isObject(t) && typeof t.sig === 'string' && typeof t.room === 'string' && typeof t.branch === 'string' && typeof t.at === 'number';

export function frictionOf(env: NodeJS.ProcessEnv = process.env): Friction {
  try {
    const raw = readJson(file(env));
    if (!isObject(raw)) return { groups: {}, tries: [] };
    const groups = isObject(raw.groups) ? Object.entries(raw.groups).filter(([, g]) => isGroup(g)) : [];
    return { groups: Object.fromEntries(groups) as Record<string, Group>, tries: Array.isArray(raw.tries) ? raw.tries.filter(isTry) : [] };
  } catch {
    return { groups: {}, tries: [] };
  }
}

// Read, change and write under the lock. Unlike reading, writing must not treat a broken file as empty.
export function changeFriction<T>(env: NodeJS.ProcessEnv, edit: (f: Friction) => T): T {
  return withLock(file(env), () => {
    const raw = readJson(file(env));
    if (raw !== undefined && !isObject(raw)) throw new Error(`${file(env)} is not an object`);
    const f = frictionOf(env);
    const out = edit(f);
    const keep = Object.values(f.groups).sort((a, b) => b.last - a.last).slice(0, MAX_GROUPS);
    writeJson(file(env), { groups: Object.fromEntries(keep.map((g) => [g.sig, g])), tries: f.tries.slice(-MAX_TRIES) });
    return out;
  });
}

// The names that must not reach a signature: this room, its chef and every account.
function namesOf(room: string, env: NodeJS.ProcessEnv): string[] {
  const r = readRoom(room, env);
  // The account of the room too: it may be one the config no longer has, which is just when it is named.
  return [room, ...(r?.parent ? [r.parent] : []), ...(r?.account ? [r.account] : []), ...loadConfig(env, () => {}).accounts.map((a) => a.name)];
}

// One turn counts a signature once, however often it happened in it.
export function recordFriction(room: string, events: Event[], env: NodeJS.ProcessEnv = process.env): void {
  const mine = events.filter((e) => !(e.kind === 'failed' && NOT_OURS.includes(e.detail)));
  if (mine.length === 0) return;
  const names = namesOf(room, env);
  const sigs = new Map(mine.map((e) => [signature(e, names), e]));
  const now = Date.now();
  changeFriction(env, (f) => {
    for (const [sig, e] of sigs) {
      const g = f.groups[sig];
      f.groups[sig] = {
        sig,
        kind: e.kind,
        count: (g?.count ?? 0) + 1,
        first: g?.first ?? now,
        last: now,
        rooms: [...(g?.rooms ?? []).filter((r) => r !== room), room].slice(-MAX_ROOMS),
        sample: tidy(`${e.detail && e.kind === 'failed' ? `${e.detail}: ` : ''}${e.text}`).slice(0, MAX_SAMPLE) || (g?.sample ?? ''),
      };
    }
  });
}

// Most frequent first, then the most recent.
export const byFrequency = (f: Friction): Group[] => Object.values(f.groups).sort((a, b) => b.count - a.count || b.last - a.last);
export const frictionGroups = (env: NodeJS.ProcessEnv = process.env): Group[] => byFrequency(frictionOf(env));
export const frictionTries = (env: NodeJS.ProcessEnv = process.env): Try[] => frictionOf(env).tries;
