// Mistakes found in code the crew wrote, and the check that now catches each one. One list per repository, for
// every account. The check itself lives in the repository; this only remembers that it exists, or is still owed.
import { join } from 'node:path';
import { isObject } from './config.js';
import { git } from './git.js';
import { dirs } from './paths.js';
import { readJson, withLock, writeJson } from './store.js';

const MAX = 200;
const MAX_LENGTH = 300;

export interface Rule {
  mistake: string;
  // The file in the repository that fails when the mistake comes back. Absent while there is none.
  guard?: string;
  // Why nothing can check it.
  why?: string;
  at: number;
}

const file = (env: NodeJS.ProcessEnv) => join(dirs(env).config, 'rules.json');
// Entries end up in a prompt, so each is one short line.
const tidy = (s: string) => s.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, MAX_LENGTH);
export const tidyPath = (s: string): string => s.trim().replace(/^`+|`+$/g, '').replaceAll('\\', '/').replace(/^\.\//, '');

// The same for every clone and worktree of a repository: "owner/name" from its remote, or else its own git folder.
export function repoKey(dir: string): string {
  const url = git(dir, ['remote', 'get-url', 'origin']);
  const named = url.ok ? /([^/:\\]+\/[^/\\]+?)(?:\.git)?\/*$/.exec(url.out)?.[1] : undefined;
  if (named) return named;
  const common = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!common.ok) throw new Error(`${dir} is not inside a git repository`);
  return common.out;
}

const isRule = (v: unknown): v is Rule => isObject(v) && typeof v.mistake === 'string' && (v.guard === undefined || typeof v.guard === 'string') && (v.why === undefined || typeof v.why === 'string');

// Oldest first.
export function rules(key: string, env: NodeJS.ProcessEnv = process.env): Rule[] {
  try {
    const raw = readJson(file(env));
    const list = isObject(raw) && Object.hasOwn(raw, key) ? raw[key] : undefined;
    return Array.isArray(list) ? list.filter(isRule) : [];
  } catch {
    return [];
  }
}

function change(key: string, env: NodeJS.ProcessEnv, edit: (list: Rule[]) => Rule[]): void {
  withLock(file(env), () => {
    // Unlike reading, writing must not treat a broken file as empty and wipe it.
    const raw = readJson(file(env));
    if (raw !== undefined && !isObject(raw)) throw new Error(`${file(env)} is not an object`);
    writeJson(file(env), { ...raw, [key]: edit(rules(key, env)).slice(-MAX) });
  });
}

// Saving a mistake again replaces it, which is how one without a check gets its check.
export function addRule(key: string, r: { mistake: string; guard?: string; why?: string }, env: NodeJS.ProcessEnv = process.env): Rule {
  const mistake = tidy(r.mistake);
  if (!mistake) throw new Error('say what the mistake was');
  const guard = r.guard ? tidyPath(r.guard) : '';
  const why = r.why ? tidy(r.why) : '';
  const rule: Rule = { mistake, ...(guard ? { guard } : why ? { why } : {}), at: Date.now() };
  change(key, env, (list) => [...list.filter((x) => x.mistake !== mistake), rule]);
  return rule;
}

export function removeRule(key: string, n: number, env: NodeJS.ProcessEnv = process.env): Rule {
  let gone: Rule | undefined;
  change(key, env, (list) => {
    gone = list[n - 1];
    if (!gone) throw new Error(`no rule ${n}; there are ${list.length}`);
    return list.filter((x) => x !== gone);
  });
  return gone!;
}

// For a brief: the newest that fit.
export function recall(list: Rule[], budget = 4000): string[] {
  const out: string[] = [];
  let used = 0;
  for (const r of [...list].reverse()) {
    const line = `- ${r.mistake} (${r.guard ? `checked by ${r.guard}` : 'nothing checks this yet'})`;
    if ((used += line.length + 1) > budget) break;
    out.unshift(line);
  }
  return out;
}
