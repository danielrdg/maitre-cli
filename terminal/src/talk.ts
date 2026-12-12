// The report of a room is mostly the last thing said in it. Which line that is, so it is shown once.
// Only types are imported: it runs in the page.
import type { TalkItem } from './api';

// What a brigade puts before the pass's notes to make its report.
const PREFIX = /^(Approved at the pass after \d+ reviews?\.|NOT approved at the pass after \d+ reviews\. Still open:)\s*/;
// A report that was cut is only known by its start, which has to be long to mean something.
const MIN_CUT = 80;

const norm = (s: string): string =>
  s
    .split('\n')
    .filter((l) => !/^\W*VERDICT:/i.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

// The index of the last thing said when it repeats the report, or -1. Tool and pass lines may follow it.
export function echoOf(report: string, lines: TalkItem[]): number {
  let i = lines.length - 1;
  while (i >= 0 && lines[i]!.kind !== 'say') i--;
  if (i < 0) return -1;
  const r = norm(report.replace(PREFIX, ''));
  const s = norm(lines[i]!.text);
  if (!r || !s) return -1;
  return r === s || (r.length >= MIN_CUT && s.startsWith(r)) ? i : -1;
}
