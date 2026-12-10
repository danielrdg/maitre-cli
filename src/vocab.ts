// Words that voice dictation gets wrong. Claude Code transcribes on Anthropic's side and takes no dictionary,
// so the chef is told what was probably meant. One list for every account.
import { join } from 'node:path';
import { isObject } from './config.js';
import { dirs } from './paths.js';
import { readJson, withLock, writeJson } from './store.js';

const MAX = 200;
const MAX_LENGTH = 60;
const file = (env: NodeJS.ProcessEnv) => join(dirs(env).config, 'vocabulary.json');

// Entries end up in a system prompt, so each is one short line.
const tidy = (s: string) => s.replace(/[\s\p{Cc}]+/gu, ' ').trim();

// What was heard (lower case) to what was meant, oldest first.
export function vocabulary(env: NodeJS.ProcessEnv = process.env): [string, string][] {
  try {
    const raw = readJson(file(env));
    return isObject(raw) ? Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string') : [];
  } catch {
    return [];
  }
}

// The newest words that fit: the guide travels on the command line, which Windows cuts off at 32k characters.
export function learned(words: [string, string][], budget = 3000): string[] {
  const out: string[] = [];
  let used = 0;
  for (const [from, to] of [...words].reverse()) {
    const entry = `"${from}" means "${to}"`;
    if ((used += entry.length + 2) > budget) break;
    out.unshift(entry);
  }
  return out;
}

function change(env: NodeJS.ProcessEnv, edit: (words: Map<string, string>) => void): void {
  withLock(file(env), () => {
    // Unlike reading, writing must not treat a broken file as empty and wipe it.
    readJson(file(env));
    const words = new Map(vocabulary(env));
    edit(words);
    writeJson(file(env), Object.fromEntries([...words].slice(-MAX)));
  });
}

export function addWord(heard: string, meant: string, env: NodeJS.ProcessEnv = process.env): void {
  const from = tidy(heard).toLowerCase();
  const to = tidy(meant);
  if (!from || !to) throw new Error('give what was heard and what was meant');
  if (from.length > MAX_LENGTH || to.length > MAX_LENGTH) throw new Error(`keep each side under ${MAX_LENGTH} characters`);
  change(env, (words) => {
    words.delete(from);
    words.set(from, to);
  });
}

export function removeWord(heard: string, env: NodeJS.ProcessEnv = process.env): void {
  const from = tidy(heard).toLowerCase();
  change(env, (words) => {
    if (!words.delete(from)) throw new Error(`nothing saved for "${from}"`);
  });
}
