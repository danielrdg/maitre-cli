// The look: neon pink and gold over dark lacquer. Colour is truecolor when the terminal can, 256-colour
// otherwise, and none for NO_COLOR, a pipe or TERM=dumb. Boxes are measured, never padded by eye, and fall
// back to ASCII where Unicode glyphs would not draw one column wide.
import { release } from 'node:os';

export interface Look {
  color: 'truecolor' | '256' | 'none';
  unicode: boolean;
}

export function lookOf(
  env: NodeJS.ProcessEnv = process.env,
  isTTY: boolean = process.stdout.isTTY === true,
  platform: NodeJS.Platform = process.platform,
  osRelease: string = release(),
): Look {
  const set = (v: string | undefined) => v !== undefined && v !== '';
  const forced = set(env.FORCE_COLOR) && env.FORCE_COLOR !== '0';
  const off = set(env.NO_COLOR) || env.FORCE_COLOR === '0' || (!forced && (!isTTY || env.TERM === 'dumb'));
  // Windows sets no COLORTERM, yet its console has drawn truecolor since build 14931.
  const winTrue = platform === 'win32' && (set(env.WT_SESSION) || Number(osRelease.split('.')[2]) >= 14931);
  const trueColor = env.TERM_PROGRAM !== 'Apple_Terminal' && (/truecolor|24bit/i.test(env.COLORTERM ?? '') || /kitty|-direct/.test(env.TERM ?? '') || winTrue);
  const color = off ? 'none' : trueColor ? 'truecolor' : '256';

  // POSIX precedence: the first locale variable that is set wins.
  const locale = [env.LC_ALL, env.LC_CTYPE, env.LANG].find(set);
  let unicode: boolean;
  if (set(env.MAITRE_ASCII) || env.TERM === 'dumb' || env.TERM === 'linux') unicode = false;
  // East Asian locales draw the box and state glyphs two columns wide.
  else if (locale !== undefined) unicode = /utf-?8/i.test(locale) && !/^(ja|ko|zh)/i.test(locale);
  // The classic Windows console's font lacks several of the state glyphs; Windows Terminal and editors have them.
  else if (platform === 'win32') unicode = set(env.WT_SESSION) || set(env.TERM_PROGRAM) || set(env.TERM);
  else unicode = set(env.TERM);
  return { color, unicode };
}

export type Tone = 'gold' | 'neon' | 'green' | 'blue' | 'red' | 'grey' | 'cream';
export const RGB: Record<Tone, [number, number, number]> = {
  gold: [217, 164, 65],
  neon: [255, 95, 162],
  green: [95, 211, 154],
  blue: [91, 156, 245],
  red: [232, 84, 78],
  grey: [150, 135, 125],
  cream: [245, 230, 205],
};
// Nearest xterm-256 entries for the same tones.
const C256: Record<Tone, number> = { gold: 179, neon: 205, green: 79, blue: 75, red: 167, grey: 245, cream: 230 };

const RESET = '\x1b[0m';

export interface Paint {
  look: Look;
  tone(t: Tone, s: string): string;
  bold(s: string): string;
  dim(s: string): string;
  select(s: string): string;
  // Gradient across the characters of s, from one tone to another.
  gradient(s: string, a: Tone, b: Tone): string;
}

export function painter(look: Look = lookOf()): Paint {
  const on = look.color !== 'none';
  const fg = (t: Tone) => (look.color === 'truecolor' ? `\x1b[38;2;${RGB[t].join(';')}m` : `\x1b[38;5;${C256[t]}m`);
  const wrap = (code: string, s: string) => (on ? `${code}${s}${RESET}` : s);
  return {
    look,
    tone: (t, s) => wrap(on ? fg(t) : '', s),
    bold: (s) => wrap('\x1b[1m', s),
    dim: (s) => wrap('\x1b[2m', s),
    select(s) {
      if (!on) return s;
      const bg = look.color === 'truecolor' ? '\x1b[48;2;74;28;40m' : '\x1b[48;5;52m';
      // Every reset inside s would end the background: put it back after each.
      return `${bg}${s.replaceAll(RESET, RESET + bg)}${RESET}`;
    },
    gradient(s, a, b) {
      if (look.color !== 'truecolor') return wrap(on ? fg(a) : '', s);
      const chars = [...s];
      const painted = chars.map((c, i) => {
        const t = chars.length > 1 ? i / (chars.length - 1) : 0;
        return `\x1b[38;2;${RGB[a].map((v, k) => Math.round(v + (RGB[b][k]! - v) * t)).join(';')}m${c}`;
      });
      return painted.join('') + RESET;
    },
  };
}

const ANSI = /\x1b\[[0-9;]*m/g;
const ZERO = /[\p{Mn}\p{Me}​-‏︀-️]/u;
// shortcut: East Asian wide and emoji blocks only, use a full wcwidth table if other scripts misalign.
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]/u;
const charWidth = (c: string): number => (ZERO.test(c) ? 0 : WIDE.test(c) ? 2 : 1);

export function visibleLength(s: string): number {
  let n = 0;
  for (const c of s.replace(ANSI, '')) n += charWidth(c);
  return n;
}

// Text written by an agent or read from disk goes through this: no escape sequence reaches the terminal.
export function clean(s: string): string {
  return s
    .replace(/\x1b(\[[0-?]*[ -\/]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\)?|.)?/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f‪-‮⁦-⁩]/g, '')
    .trim();
}

export function padEnd(s: string, width: number): string {
  return s + ' '.repeat(Math.max(0, width - visibleLength(s)));
}

// Cuts s to `width` columns with an ellipsis, keeping colour codes intact.
export function clip(s: string, width: number, look: Look = lookOf()): string {
  if (visibleLength(s) <= width) return s;
  let out = '';
  let seen = 0;
  let cut = false;
  // The capture group keeps the escape codes as their own pieces.
  for (const piece of s.split(/(\x1b\[[0-9;]*m)/)) {
    if (piece.startsWith('\x1b[')) {
      out += piece;
      continue;
    }
    for (const c of piece) {
      if (cut || seen + charWidth(c) > width - 1) {
        cut = true;
        break;
      }
      out += c;
      seen += charWidth(c);
    }
  }
  return `${out}${look.unicode ? '…' : '~'}${s.includes('\x1b[') ? RESET : ''}`;
}

const UNICODE = { work: '●', blocked: '▲', plated: '✦', nap: '☾', idle: '◆', ghost: '⚠', ok: '✔', fail: '✘', open: '▾', closed: '▸', branch: '├─', last: '╰─', pointer: '❯', dot: '·', h: '─', v: '│', tl: '╭', tr: '╮', bl: '╰', br: '╯', ml: '├', mr: '┤' };
const ASCII: typeof UNICODE = { work: '*', blocked: '!', plated: '+', nap: 'z', idle: 'o', ghost: '?', ok: 'v', fail: 'x', open: 'v', closed: '>', branch: '|-', last: '`-', pointer: '>', dot: '-', h: '-', v: '|', tl: '+', tr: '+', bl: '+', br: '+', ml: '+', mr: '+' };
export type Glyphs = typeof UNICODE;

export const glyphs = (look: Look = lookOf()): Glyphs => (look.unicode ? UNICODE : ASCII);

// A rounded box of `width` columns; every line is measured, so colour codes and the ellipsis never break the border.
// The line '---' draws a divider.
export function box(title: string, lines: string[], width: number, paint: Paint): string[] {
  const g = glyphs(paint.look);
  const inner = width - 4;
  const gold = (s: string) => paint.tone('gold', s);
  const head = clip(title, width - 6, paint.look);
  const out = [gold(`${g.tl}${g.h} `) + paint.bold(paint.gradient(head.replace(ANSI, ''), 'neon', 'gold')) + gold(` ${g.h.repeat(Math.max(0, width - 5 - visibleLength(head)))}${g.tr}`)];
  for (const l of lines) {
    if (l === '---') out.push(gold(g.ml + g.h.repeat(width - 2) + g.mr));
    else out.push(`${gold(g.v)} ${padEnd(clip(l, inner, paint.look), inner)} ${gold(g.v)}`);
  }
  out.push(gold(g.bl + g.h.repeat(width - 2) + g.br));
  return out;
}
