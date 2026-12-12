// Limits on what the user can drag or step through. No imports: the page and the settings share them.
export const SIDEBAR = { min: 120, max: 800 };
export const FONT = { min: 6, max: 72 };

export const clampFont = (size: number): number => Math.max(FONT.min, Math.min(FONT.max, size));

// The sidebar keeps at least its minimum and never takes more than half the window.
export const clampSidebar = (px: number, windowWidth: number): number => Math.round(Math.max(SIDEBAR.min, Math.min(px, windowWidth / 2)));
