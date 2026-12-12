// Limits on what the user can drag or step through. No imports: the page and the settings share them.
export const SIDEBAR = { min: 120, max: 800 };
export const FONT = { min: 6, max: 72 };

// The background image's fit as CSS. Here, not in look.ts, which the page cannot import.
export function fitStyle(fit: 'cover' | 'contain' | 'tile' | 'center'): { size: string; repeat: string; position: string } {
  if (fit === 'tile') return { size: 'auto', repeat: 'repeat', position: 'top left' };
  return { size: fit === 'center' ? 'auto' : fit, repeat: 'no-repeat', position: 'center' };
}

// What a selection puts on the clipboard: only a selection that holds something, and only when asked for.
export const toCopy = (enabled: boolean, text: string): string | undefined => (enabled && text !== '' ? text : undefined);

export const clampFont =(size: number): number => Math.max(FONT.min, Math.min(FONT.max, size));

// The sidebar keeps at least its minimum and never takes more than half the window.
export const clampSidebar = (px: number, windowWidth: number): number => Math.round(Math.max(SIDEBAR.min, Math.min(px, windowWidth / 2)));
