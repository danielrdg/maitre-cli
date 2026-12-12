// Every shortcut, one table for each system. No imports: the page uses it and so do the tests.
export type Action = 'newTab' | 'closeTab' | 'nextTab' | 'prevTab' | `gotoTab${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}` | 'copy' | 'paste' | 'find' | 'fontUp' | 'fontDown' | 'fontReset' | 'newChef' | 'toggleSidebar';

export interface Binding {
  action: Action;
  // A lower-case letter, a digit, "=", "-", "[", "]" or "tab".
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  // Left to the system, which does it through its own menu: acting on it too would do it twice.
  native: boolean;
}

export interface Keys {
  key: string;
  code: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

type Mod = 'ctrl' | 'shift' | 'alt' | 'meta' | 'native';
const bind = (action: Action, key: string, ...mods: Mod[]): Binding => ({ action, key, ctrl: mods.includes('ctrl'), shift: mods.includes('shift'), alt: mods.includes('alt'), meta: mods.includes('meta'), native: mods.includes('native') });
const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function keymap(platform: string): Binding[] {
  if (platform === 'darwin')
    return [
      bind('newTab', 't', 'meta'),
      bind('closeTab', 'w', 'meta'),
      bind('copy', 'c', 'meta', 'native'),
      bind('paste', 'v', 'meta', 'native'),
      bind('find', 'f', 'meta'),
      bind('newChef', 'n', 'meta', 'shift'),
      bind('toggleSidebar', 'b', 'meta'),
      bind('nextTab', ']', 'meta', 'shift'),
      bind('prevTab', '[', 'meta', 'shift'),
      ...DIGITS.map((n) => bind(`gotoTab${n}`, String(n), 'meta')),
      bind('fontUp', '=', 'meta'),
      bind('fontUp', '=', 'meta', 'shift'),
      bind('fontDown', '-', 'meta'),
      bind('fontReset', '0', 'meta'),
    ];
  // Ctrl with a letter belongs to the shell, so the letters take Shift too.
  return [
    bind('newTab', 't', 'ctrl', 'shift'),
    bind('closeTab', 'w', 'ctrl', 'shift'),
    bind('copy', 'c', 'ctrl', 'shift'),
    bind('paste', 'v', 'ctrl', 'shift'),
    bind('find', 'f', 'ctrl', 'shift'),
    bind('newChef', 'n', 'ctrl', 'shift'),
    bind('toggleSidebar', 'b', 'ctrl', 'shift'),
    bind('nextTab', 'tab', 'ctrl'),
    bind('prevTab', 'tab', 'ctrl', 'shift'),
    ...DIGITS.map((n) => bind(`gotoTab${n}`, String(n), 'alt')),
    bind('fontUp', '=', 'ctrl'),
    bind('fontUp', '=', 'ctrl', 'shift'),
    // Not with Shift: Ctrl+_ is undo in a shell.
    bind('fontDown', '-', 'ctrl'),
    bind('fontReset', '0', 'ctrl'),
  ];
}

// What the pressed key may be called. A Latin letter is the one the layout types; anything else also counts by
// where the key is, so digits and brackets work on layouts that need Shift or AltGr for them.
function names(k: Keys): string[] {
  if (/^[a-z]$/i.test(k.key)) return [k.key.toLowerCase()];
  const typed = k.key === 'Tab' ? 'tab' : k.key === '+' ? '=' : k.key;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(k.code)?.[1];
  const letter = /^Key([A-Z])$/.exec(k.code)?.[1]?.toLowerCase();
  const other = ({ Equal: '=', NumpadAdd: '=', Minus: '-', NumpadSubtract: '-', BracketLeft: '[', BracketRight: ']' } as Record<string, string>)[k.code];
  return [typed, digit ?? letter ?? other ?? typed];
}

export function bindingFor(platform: string, k: Keys): Binding | undefined {
  // Alt with the number pad types a character by its code on Windows.
  if (k.alt && k.code.startsWith('Numpad')) return undefined;
  const pressed = names(k);
  return keymap(platform).find((b) => b.ctrl === k.ctrl && b.shift === k.shift && b.alt === k.alt && b.meta === k.meta && pressed.includes(b.key));
}

export const actionFor = (platform: string, k: Keys): Action | undefined => bindingFor(platform, k)?.action;

// For tooltips and the README: "Ctrl+Shift+T", "Cmd+T".
export function label(platform: string, action: Action): string {
  const b = keymap(platform).find((x) => x.action === action);
  if (!b) return '';
  const key = b.key === 'tab' ? 'Tab' : b.key.toUpperCase();
  return [b.meta ? 'Cmd' : '', b.ctrl ? 'Ctrl' : '', b.alt ? 'Alt' : '', b.shift ? 'Shift' : '', key].filter(Boolean).join('+');
}

// The field for an answer takes either key; the page names the one of the system.
export const sendLabel = (platform: string): string => (platform === 'darwin' ? 'Cmd+Enter' : 'Ctrl+Enter');
