// Limits on what the user can drag or step through. No imports: the page and the settings share them.
export const SIDEBAR = { min: 120, max: 800 };
export const FONT = { min: 6, max: 72 };

export const clampFont = (size: number): number => Math.max(FONT.min, Math.min(FONT.max, size));

export const WINDOW = { width: 1200, height: 760, minWidth: 480, minHeight: 360 };
// shortcut: room for a title bar the window manager may draw outside the size Electron is given, not measured; measure it on X11 if a window still overflows
const FRAME = 48;

// The window asked for, cut to the work area so that its bottom edge is on the screen.
export const windowSize = (work: { width: number; height: number }) => ({
  width: Math.min(WINDOW.width, work.width),
  height: Math.min(WINDOW.height, work.height - FRAME),
});

// The sidebar keeps at least its minimum and never takes more than half the window.
export const clampSidebar = (px: number, windowWidth: number): number => Math.round(Math.max(SIDEBAR.min, Math.min(px, windowWidth / 2)));
