// The CLI's state marks and colours, for a page instead of a terminal.
import { painter, RGB, type Tone } from '../../src/theme.js';
import { mark, TONE } from '../../src/view.js';
import type { State } from '../../src/crew.js';
import { contrast, mix, readable, rgba } from './colors';
import type { Theme } from './themes';

// A tone as a CSS variable: the page sets it from the theme, so that it stays readable on any background.
export const tone = (t: Tone): string => `var(--${t})`;

// The glyph alone: the page colours it itself.
export const stateMark = (state: State): { mark: string; color: string } => ({ mark: mark(state, painter({ color: 'none', unicode: true })), color: tone(TONE[state]) });

// Electron gives a transparent window only at creation, and on Windows only without a frame, which this one has.
export function windowTransparent(opacity: number, platform: string): { transparent: boolean; warning?: string } {
  if (platform === 'win32') return opacity < 1 ? { transparent: false, warning: 'terminal.opacity: Windows cannot make a framed window see-through; the window stays opaque' } : { transparent: false };
  return { transparent: opacity < 1 };
}

const hexOf = (t: Tone): string => '#' + RGB[t].map((v) => v.toString(16).padStart(2, '0')).join('');

// The window's colours from the theme: a background, a slightly lighter panel, text and dimmed text that
// read on both, an accent, and the CLI's tones moved just enough to be seen on them.
export function chromeVars(theme: Theme, opacity: number, transparent: boolean): Record<string, string> {
  const bg = theme.background;
  const panel = mix(bg, theme.foreground, 0.06);
  const both = [bg, panel];
  const fg = readable(theme.foreground, both, 4.5);
  const dim = readable(mix(fg, bg, 0.4), both, 4.5);
  const accent = [theme.magenta, theme.brightMagenta, theme.blue, theme.brightBlue, theme.cursor].find((c) => Math.min(...both.map((b) => contrast(c, b))) >= 3) ?? readable(theme.magenta, both, 3);
  // The sidebar and the tab strip are a little more opaque than the shell.
  const o = transparent ? opacity : 1;
  const c = o + (1 - o) / 2;
  const tones = Object.fromEntries((['gold', 'neon', 'green', 'blue', 'red'] as Tone[]).map((t) => [t, readable(hexOf(t), both, 3)]));
  return { bg, panel, line: mix(bg, theme.foreground, 0.2), fg, dim, accent, 'bg-a': rgba(bg, o), 'bg-chrome': rgba(bg, c), 'panel-chrome': rgba(panel, c), ...tones, grey: dim, cream: fg };
}

// xterm paints the cell background itself unless it is transparent, so the page's own background shows.
export const xtermTheme = (theme: Theme): Record<string, string> => ({ ...theme, background: theme.background + '00' });

// What the CLI's clean() takes out of a line, but the spaces stay: indentation is what nests a list and lays
// out code.
const cleanLine = (s: string): string =>
  s
    .replace(/\t/g, '    ')
    .replace(/\x1b(\[[0-?]*[ -\/]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\)?|.)?/g, '')
    .replace(/[\x00-\x1f\x7f-\x9f‪-‮⁦-⁩]/g, '')
    .trimEnd();

// Text an agent wrote, with its lines and their indentation kept and nothing else that controls a display.
export function cleanLines(s: string): string {
  const lines = s.split('\n').map(cleanLine);
  let from = 0;
  let to = lines.length;
  while (from < to && !lines[from]) from++;
  while (to > from && !lines[to - 1]) to--;
  return lines.slice(from, to).join('\n');
}
