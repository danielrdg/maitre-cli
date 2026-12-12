// From a kitty.conf to the `terminal` settings that match it. No electron and no DOM.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configFile, isObject } from '../../src/config.js';
import { dirs } from '../../src/paths.js';
import { readJson, withLock, writeJson } from '../../src/store.js';
import { themeFromKitty, themeText } from './kitty';
import { DEFAULT_THEME, THEMES } from './themes';

export interface Imported {
  terminal: Record<string, unknown>;
  // The colours as a kitty theme file, when the file has any.
  theme?: string;
  warnings: string[];
}

export const IMPORTED_THEME = 'kitty';
const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, n));
const first = (v: string): string => v.trim().split(/\s+/)[0] ?? '';

export function kittyImport(map: Map<string, string>): Imported {
  const terminal: Record<string, unknown> = {};
  const warnings: string[] = [];
  const get = (k: string) => map.get(k);

  const font = get('font_family');
  if (font !== undefined) {
    const fam = /^family=(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(font);
    const name = fam ? (fam[1] ?? fam[2] ?? fam[3] ?? '') : font.trim();
    if (/^[\p{L}\p{N} _\-.]{1,100}$/u.test(name) && name !== 'auto') terminal.fontFamily = `${name}, monospace`;
    else warnings.push(`font_family "${font.slice(0, 40)}" is not a plain font name; skipped`);
  }
  const size = Number(get('font_size'));
  if (get('font_size') !== undefined) {
    // kitty's size is in points, ours in pixels: 1 pt is 4/3 px.
    if (Number.isFinite(size) && size > 0) terminal.fontSize = Math.round(((size * 4) / 3) * 10) / 10;
    else warnings.push('font_size is not a number; skipped');
  }
  const pad = get('window_padding_width');
  if (pad !== undefined) {
    const n = pad.trim().split(/\s+/).map(Number);
    if (n.length >= 1 && n.length <= 4 && n.every((x) => Number.isFinite(x) && x >= 0)) {
      const [top, second, third, fourth] = n as [number, number?, number?, number?];
      // 1: all; 2: top and bottom, left and right; 3: top, left and right, bottom; 4: top, right, bottom, left.
      const [v, h, bottom, left] = n.length === 1 ? [top, top, top, top] : n.length === 2 ? [top, second!, top, second!] : n.length === 3 ? [top, second!, third!, second!] : [top, second!, third!, fourth!];
      if (bottom !== v || left !== h) warnings.push('window_padding_width differs between its sides; the top and right values are used');
      terminal.padding = [v, h];
    } else warnings.push('window_padding_width is not 1 to 4 numbers; skipped');
  }
  const shape = get('cursor_shape');
  if (shape !== undefined) {
    const s = first(shape);
    if (s === 'beam') terminal.cursorStyle = 'bar';
    else if (s === 'block' || s === 'underline') terminal.cursorStyle = s;
    else warnings.push(`cursor_shape "${s.slice(0, 20)}" is not known; skipped`);
  }
  const blink = get('cursor_blink_interval');
  if (blink !== undefined) {
    const n = Number(first(blink));
    if (Number.isFinite(n)) terminal.cursorBlink = n !== 0;
    else warnings.push('cursor_blink_interval is not a number; skipped');
  }
  const copy = get('copy_on_select');
  if (copy !== undefined) {
    const c = first(copy);
    if (c === 'clipboard' || c === 'yes' || c === 'true') terminal.copyOnSelect = true;
    else if (c === 'no' || c === 'false') terminal.copyOnSelect = false;
    else warnings.push(`copy_on_select ${c.slice(0, 20)} (a kitty buffer) has no equivalent; skipped`);
  }
  const opacity = get('background_opacity');
  if (opacity !== undefined) {
    const n = Number(first(opacity));
    if (Number.isFinite(n)) {
      terminal.opacity = clamp(n, 0.1, 1);
      if (terminal.opacity !== n) warnings.push(`background_opacity ${n} is out of range, using ${terminal.opacity}`);
    } else warnings.push('background_opacity is not a number; skipped');
  }
  const lines = get('scrollback_lines');
  if (lines !== undefined) {
    const n = Number(first(lines));
    if (Number.isFinite(n)) terminal.scrollback = n < 0 ? 100_000 : clamp(Math.round(n), 0, 100_000);
    else warnings.push('scrollback_lines is not a number; skipped');
  }
  if (get('background_image') !== undefined) warnings.push('background_image is not imported; set terminal.backgroundImage yourself');

  const colours = themeFromKitty(map, THEMES[DEFAULT_THEME]!);
  warnings.push(...colours.warnings);
  let theme: string | undefined;
  if (colours.count > 0) {
    terminal.theme = IMPORTED_THEME;
    theme = themeText(colours.theme);
  }
  return { terminal, ...(theme !== undefined ? { theme } : {}), warnings };
}

// Writes <config>/themes/kitty.conf and merges the settings into the `terminal` key of config.json, which stays
// as it is otherwise. A config.json that is not JSON is refused.
export function writeImport(imported: Imported, env: NodeJS.ProcessEnv): string[] {
  const file = configFile(env);
  const lines: string[] = [];
  withLock(file, () => {
    const config = readJson(file) ?? {};
    if (!isObject(config)) throw new Error(`${file} is not a JSON object`);
    if (imported.theme !== undefined) {
      const dir = join(dirs(env).config, 'themes');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${IMPORTED_THEME}.conf`), imported.theme);
      lines.push(`wrote ${join(dir, `${IMPORTED_THEME}.conf`)}`);
    }
    writeJson(file, { ...config, terminal: { ...(isObject(config.terminal) ? config.terminal : {}), ...imported.terminal } });
    lines.push(`updated the terminal key of ${file}`);
  });
  return lines;
}
