// The CLI's state marks and colours, for a page instead of a terminal.
import { clean, painter, RGB, type Tone } from '../../src/theme.js';
import { mark, TONE } from '../../src/view.js';
import type { State } from '../../src/crew.js';

export const rgb = (tone: Tone): string => `rgb(${RGB[tone].join(', ')})`;

export const COLORS: Record<string, string> = Object.fromEntries((Object.keys(RGB) as Tone[]).map((t) => [t, rgb(t)]));

// The glyph alone: the page colours it itself.
export const stateMark = (state: State): { mark: string; color: string } => ({ mark: mark(state, painter({ color: 'none', unicode: true })), color: rgb(TONE[state]) });

// Text an agent wrote, with its line breaks kept and nothing else that controls a display.
export const cleanLines = (s: string): string => s.split('\n').map(clean).join('\n').trim();
