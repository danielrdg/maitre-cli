// The `terminal` key of maitre-cli's config.json. Every key is optional. A wrong type is ignored with a warning; a
// number out of range is moved to the limit, with a warning.
import { isAbsolute } from 'node:path';
import { configFile, isObject } from '../../src/config.js';
import { readJson } from '../../src/store.js';
import type { Settings } from './api';
import { clampFont, FONT, SIDEBAR } from './layout';
import { DEFAULT_THEME, validColors } from './themes';

export const DEFAULTS: Settings = {
  fontFamily: 'ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace',
  fontSize: 13,
  sidebarWidth: 260,
  lineHeight: 1,
  padding: { vertical: 6, horizontal: 6 },
  cursorStyle: 'block',
  cursorBlink: true,
  copyOnSelect: false,
  scrollback: 10_000,
  theme: DEFAULT_THEME,
  colors: {},
  opacity: 1,
  backgroundImageOpacity: 0.25,
  backgroundImageFit: 'cover',
};

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && !v.includes('\0');
const oneOf = <T extends string>(...all: T[]) => (v: unknown): v is T => all.includes(v as T);
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
// A font name is letters, digits and the few marks a family list uses: nothing that could end a CSS declaration.
const family = (v: unknown): v is string => text(v) && /^[\p{L}\p{N} _\-.,'"]{1,200}$/u.test(v) && (v.match(/'/g)?.length ?? 0) % 2 === 0 && (v.match(/"/g)?.length ?? 0) % 2 === 0;
const filePath = (v: unknown): v is string => text(v) && v.length <= 1000;

export function parseSettings(raw: unknown): { settings: Settings; warnings: string[] } {
  const settings: Settings = { ...DEFAULTS, padding: { ...DEFAULTS.padding }, colors: {} };
  const warnings: string[] = [];
  const given = isObject(raw) ? raw.terminal : undefined;
  if (given === undefined) return { settings, warnings };
  if (!isObject(given)) return { settings, warnings: ['config.json: ignoring invalid terminal'] };
  const invalid = (key: string) => warnings.push(`config.json: ignoring invalid terminal.${key}`);
  const take = <T>(key: string, ok: (v: unknown) => v is T, set: (v: T) => void): void => {
    const v = given[key];
    if (v === undefined) return;
    if (ok(v)) set(v);
    else invalid(key);
  };
  const ranged = (key: string, min: number, max: number, set: (n: number) => void): void =>
    take(key, num, (v) => {
      const n = Math.max(min, Math.min(max, v));
      if (n !== v) warnings.push(`config.json: terminal.${key} out of range, using ${n}`);
      set(n);
    });

  take('fontFamily', family, (v) => (settings.fontFamily = v));
  ranged('fontSize', FONT.min, FONT.max, (n) => (settings.fontSize = clampFont(n)));
  ranged('sidebarWidth', SIDEBAR.min, SIDEBAR.max, (n) => (settings.sidebarWidth = n));
  ranged('lineHeight', 1, 3, (n) => (settings.lineHeight = n));
  const pad = given.padding;
  if (pad !== undefined) {
    const both = num(pad) ? [pad, pad] : Array.isArray(pad) && pad.length === 2 && pad.every(num) ? (pad as number[]) : undefined;
    if (both === undefined) invalid('padding');
    else {
      const [v, h] = both.map((n) => Math.max(0, Math.min(100, n))) as [number, number];
      if (v !== both[0] || h !== both[1]) warnings.push(`config.json: terminal.padding out of range, using ${v}, ${h}`);
      settings.padding = { vertical: v, horizontal: h };
    }
  }
  take('cursorStyle', oneOf('block', 'bar', 'underline'), (v) => (settings.cursorStyle = v));
  take('cursorBlink', bool, (v) => (settings.cursorBlink = v));
  take('copyOnSelect', bool, (v) => (settings.copyOnSelect = v));
  ranged('scrollback', 0, 100_000, (n) => (settings.scrollback = Math.round(n)));
  take('theme', (v): v is string => text(v) && v.length <= 200, (v) => (settings.theme = v));
  take('colors', isObject, (v) => {
    const { colors, bad } = validColors(v);
    settings.colors = colors;
    for (const k of bad) invalid(`colors.${k.slice(0, 40)}`);
  });
  ranged('opacity', 0.1, 1, (n) => (settings.opacity = n));
  take('backgroundImage', filePath, (v) => {
    if (v.startsWith('~/') || isAbsolute(v)) settings.backgroundImage = v;
    else warnings.push('config.json: terminal.backgroundImage must be an absolute path or start with ~/; ignored');
  });
  ranged('backgroundImageOpacity', 0, 1, (n) => (settings.backgroundImageOpacity = n));
  take('backgroundImageFit', oneOf('cover', 'contain', 'tile', 'center'), (v) => (settings.backgroundImageFit = v));
  take('shell', text, (v) => (settings.shell = v));
  take('shellArgs', (v): v is string[] => Array.isArray(v) && v.every((a) => typeof a === 'string' && !a.includes('\0')), (v) => (settings.shellArgs = v));
  return { settings, warnings };
}

export type ConfigState = 'ok' | 'missing' | 'invalid';

export function loadSettings(env: NodeJS.ProcessEnv): { settings: Settings; warnings: string[]; state: ConfigState } {
  try {
    const raw = readJson(configFile(env));
    return { ...parseSettings(raw), state: raw === undefined ? 'missing' : 'ok' };
  } catch (err) {
    return { settings: parseSettings(undefined).settings, warnings: [`could not read ${configFile(env)} (${(err as Error).message}); using the defaults`], state: 'invalid' };
  }
}
