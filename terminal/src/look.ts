// The CLI's state marks and colours, for a page instead of a terminal.
import { painter,RGB, type Tone } from '../../src/theme.js';
import { mark, TONE } from '../../src/view.js';
import type { State } from '../../src/crew.js';

export const rgb = (tone: Tone): string => `rgb(${RGB[tone].join(', ')})`;

export const COLORS: Record<string, string> = Object.fromEntries((Object.keys(RGB) as Tone[]).map((t) => [t, rgb(t)]));

// The glyph alone: the page colours it itself.
export const stateMark = (state: State): { mark: string; color: string } => ({ mark: mark(state, painter({ color: 'none', unicode: true })), color: rgb(TONE[state]) });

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
