// The `terminal` key of maitre-cli's config.json. Every key is optional and a bad value is ignored, as the CLI
// does with its own.
import { configFile, isObject } from '../../src/config.js';
import { readJson } from '../../src/store.js';
import type { Settings } from './api';
import { FONT, SIDEBAR } from './layout';

export const DEFAULTS: Settings = { fontFamily: 'ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace', fontSize: 13, sidebarWidth: 260 };

const within = (min: number, max: number) => (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && !v.includes('\0');

export function parseSettings(raw: unknown): { settings: Settings; warnings: string[] } {
  const settings: Settings = { ...DEFAULTS };
  const warnings: string[] = [];
  const given = isObject(raw) ? raw.terminal : undefined;
  if (given === undefined) return { settings, warnings };
  if (!isObject(given)) return { settings, warnings: ['config.json: ignoring invalid terminal'] };
  const take = <T>(key: string, ok: (v: unknown) => v is T, set: (v: T) => void): void => {
    const v = given[key];
    if (v === undefined) return;
    if (ok(v)) set(v);
    else warnings.push(`config.json: ignoring invalid terminal.${key}`);
  };
  // xterm writes the family into a style sheet, so nothing that could end the declaration.
  take('fontFamily', (v): v is string => text(v) && v.length <= 200 && !/[;{}<>]/.test(v), (v) => (settings.fontFamily = v));
  take('fontSize', within(FONT.min, FONT.max), (v) => (settings.fontSize = v));
  take('sidebarWidth', within(SIDEBAR.min, SIDEBAR.max), (v) => (settings.sidebarWidth = v));
  take('shell', text, (v) => (settings.shell = v));
  take('shellArgs', (v): v is string[] => Array.isArray(v) && v.every((a) => typeof a === 'string' && !a.includes('\0')), (v) => (settings.shellArgs = v));
  return { settings, warnings };
}

export function loadSettings(env: NodeJS.ProcessEnv): { settings: Settings; warnings: string[] } {
  try {
    return parseSettings(readJson(configFile(env)));
  } catch (err) {
    return { settings: { ...DEFAULTS }, warnings: [`could not read ${configFile(env)} (${(err as Error).message}); using the defaults`] };
  }
}
