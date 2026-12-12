// Colour themes. Most of this file is data; no electron and no DOM.
import { parseColor } from './colors';

export const THEME_KEYS = [
  'background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground', 'selectionForeground',
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
] as const;
export type ThemeKey = (typeof THEME_KEYS)[number];
export type Theme = Record<ThemeKey, string>;

const ANSI = THEME_KEYS.slice(6);
// kitty's names for the same fields.
// Null prototype: a key such as "constructor" or "__proto__" from an untrusted file must not find anything.
export const KITTY_KEYS: Record<string, ThemeKey> = Object.assign(Object.create(null), {
  background: 'background',
  foreground: 'foreground',
  cursor: 'cursor',
  cursor_text_color: 'cursorAccent',
  selection_background: 'selectionBackground',
  selection_foreground: 'selectionForeground',
  ...Object.fromEntries(ANSI.map((k, i) => [`color${i}`, k])),
});

// bg fg cursor cursorText selBg selFg, then color0 to color15.
const make = (s: string): Theme => {
  const v = s.trim().split(/\s+/).map((c) => '#' + c);
  return Object.fromEntries(THEME_KEYS.map((k, i) => [k, v[i]!])) as Theme;
};

// Written from memory of the published palettes; the README lists which are uncertain.
export const THEMES: Record<string, Theme> = Object.assign(Object.create(null), {
  'catppuccin-mocha': make('1e1e2e cdd6f4 f5e0dc 1e1e2e 585b70 cdd6f4  45475a f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 bac2de  585b70 f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 a6adc8'),
  'catppuccin-latte': make('eff1f5 4c4f69 dc8a78 eff1f5 acb0be 4c4f69  5c5f77 d20f39 40a02b df8e1d 1e66f5 ea76cb 179299 acb0be  6c6f85 d20f39 40a02b df8e1d 1e66f5 ea76cb 179299 bcc0cc'),
  monokai: make('272822 f8f8f2 f8f8f2 272822 49483e f8f8f2  272822 f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f8f8f2  75715e f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f9f8f5'),
  'one-dark': make('282c34 abb2bf 528bff 282c34 3e4451 abb2bf  282c34 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 abb2bf  5c6370 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 ffffff'),
  dracula: make('282a36 f8f8f2 f8f8f2 282a36 44475a ffffff  21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2  6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff'),
  'gruvbox-dark': make('282828 ebdbb2 ebdbb2 282828 504945 ebdbb2  282828 cc241d 98971a d79921 458588 b16286 689d6a a89984  928374 fb4934 b8bb26 fabd2f 83a598 d3869b 8ec07c ebdbb2'),
  nord: make('2e3440 d8dee9 d8dee9 2e3440 434c5e d8dee9  3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0  4c566a bf616a a3be8c ebcb8b 81a1c1 b48ead 8fbcbb eceff4'),
  'solarized-dark': make('002b36 839496 93a1a1 002b36 073642 93a1a1  073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5  002b36 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3'),
  'solarized-light': make('fdf6e3 657b83 586e75 fdf6e3 eee8d5 586e75  073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5  002b36 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3'),
  'tokyo-night': make('1a1b26 c0caf5 c0caf5 1a1b26 283457 c0caf5  15161e f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff a9b1d6  414868 f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff c0caf5'),
});
export const DEFAULT_THEME = 'catppuccin-mocha';

// "Catppuccin Mocha" and "catppuccin-mocha" are the same theme.
export const themeName = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, '-');

// A partial theme from untrusted values: what is not a colour is dropped.
export function validColors(raw: Record<string, unknown>): { colors: Partial<Theme>; bad: string[] } {
  const colors: Partial<Theme> = {};
  const bad: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    const key = KITTY_KEYS[k];
    const c = parseColor(v);
    if (key && c) colors[key] = c;
    else bad.push(k);
  }
  return { colors, bad };
}
