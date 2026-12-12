// kitty's .conf format, and a theme from it. No electron and no DOM. A file is untrusted text.
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseColor } from './colors';
import { DEFAULT_THEME, KITTY_KEYS, THEME_KEYS, THEMES, themeName, type Theme } from './themes';

export interface Parsed {
  map: Map<string, string>;
  includes: string[];
}

// Blank lines and lines that start with # are skipped. The first word is the key, the rest the value; the last
// line for a key wins.
export function parseKitty(text: string): Parsed {
  const map = new Map<string, string>();
  const includes: string[] = [];
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, key, value] = m as unknown as [string, string, string];
    if (key === 'include' || key === 'globinclude' || key === 'envinclude') includes.push(`${key} ${value}`);
    else map.set(key, value);
  }
  return { map, includes };
}

const MAX_DEPTH = 8;

// The settings of a file and of what it includes (relative to it). An include sets what it sets; the file's own
// lines come after it and win, as in kitty.
export function readKitty(path: string, read: (path: string) => string): { map: Map<string, string>; warnings: string[] } {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const load = (file: string, depth: number): Map<string, string> => {
    const full = resolve(file);
    if (seen.has(full)) {
      warnings.push(`${file}: include loop, skipped`);
      return new Map();
    }
    if (depth > MAX_DEPTH) {
      warnings.push(`${file}: includes nested more than ${MAX_DEPTH} deep, skipped`);
      return new Map();
    }
    seen.add(full);
    let parsed: Parsed;
    try {
      parsed = parseKitty(read(file));
    } catch (err) {
      if (depth === 0) throw err;
      warnings.push(`${file}: could not be read (${(err as Error).message})`);
      return new Map();
    }
    const out = new Map<string, string>();
    for (const inc of parsed.includes) {
      const [kind, ...rest] = inc.split(' ');
      const target = rest.join(' ');
      if (kind !== 'include') warnings.push(`${file}: ${kind} is not supported, skipped`);
      else if (target) for (const [k, v] of load(isAbsolute(target) ? target : join(dirname(file), target), depth + 1)) out.set(k, v);
    }
    seen.delete(full);
    for (const [k, v] of parsed.map) out.set(k, v);
    return out;
  };
  return { map: load(path, 0), warnings };
}

// kitty's colours over `base`. "none" and "background" for the cursor text keep the base.
export function themeFromKitty(map: Map<string, string>, base: Theme): { theme: Theme; warnings: string[]; count: number } {
  const theme = { ...base };
  const warnings: string[] = [];
  let count = 0;
  for (const [k, v] of map) {
    const key = KITTY_KEYS[k];
    if (!key) continue;
    if (v === 'none' || (k === 'cursor_text_color' && v === 'background')) continue;
    const c = parseColor(v);
    if (c) {
      theme[key] = c;
      count++;
    } else warnings.push(`${k}: "${v.slice(0, 40)}" is not a colour (use #rgb or #rrggbb), skipped`);
  }
  return { theme, warnings, count };
}

const REVERSE = Object.fromEntries(Object.entries(KITTY_KEYS).map(([k, v]) => [v, k]));

// The theme as a kitty .conf file.
export const themeText = (theme: Theme): string => THEME_KEYS.map((k) => `${REVERSE[k]} ${theme[k]}`).join('\n') + '\n';

export interface ThemeIo {
  themesDir: string;
  home: string;
  read: (path: string) => string;
}

export function resolveTheme(name: string, overrides: Partial<Theme>, io: ThemeIo): { theme: Theme; file?: string; warnings: string[] } {
  const base = THEMES[DEFAULT_THEME]!;
  const warnings: string[] = [];
  let theme = base;
  let file: string | undefined;
  const builtin = THEMES[themeName(name)];
  if (builtin) theme = builtin;
  else {
    const path = name.startsWith('~/') ? join(io.home, name.slice(2)) : isAbsolute(name) ? name : /^\w[\w.-]*$/.test(name) ? join(io.themesDir, `${name}.conf`) : undefined;
    if (path === undefined) warnings.push(`terminal.theme "${name.slice(0, 60)}" is not a built-in theme, a file name or an absolute path; using ${DEFAULT_THEME}`);
    else {
      file = path;
      try {
        const { map, warnings: w } = readKitty(path, io.read);
        warnings.push(...w);
        const r = themeFromKitty(map, base);
        warnings.push(...r.warnings);
        if (r.count === 0) warnings.push(`theme ${path} has no colours; using ${DEFAULT_THEME}`);
        else theme = r.theme;
      } catch (err) {
        warnings.push(`theme ${path} could not be read (${(err as Error).message}); using ${DEFAULT_THEME}`);
      }
    }
  }
  return { theme: { ...theme, ...overrides }, ...(file !== undefined ? { file } : {}), warnings };
}
