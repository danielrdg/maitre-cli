import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance } from '../../src/brigade.js';
import { MAX_TEXT } from '../../src/crew.js';
import type { Room } from '../../src/rooms.js';
import type { TalkItem } from '../src/api';
import { cleanLines } from '../src/look';
import { echoOf } from '../src/talk';

const line = (text: string, kind: TalkItem['kind'] = 'say'): TalkItem => ({ time: '10:00', role: 'passe', color: '', model: '', kind, text: cleanLines(text) });
// As the panel and the talk have them.
const echo = (report: string, lines: TalkItem[]) => echoOf(cleanLines(report), lines);

// The report a brigade makes of the pass's last message, cut as the supervisor cuts it.
function verdictReport(said: string, round: number): string {
  const room = { room: 'r', createdAt: 0, brief: 'do it', brigade: { stage: 'review', round, sessions: {} } } as unknown as Room;
  const step = advance(room, said, { rounds: 3, planReview: true } as Parameters<typeof advance>[2]);
  assert.ok(step.done !== undefined);
  return step.done.slice(0, MAX_TEXT);
}

const notes = (n: number) => Array.from({ length: n }, (_, i) => `${i}. **point** number ${i} of the review`).join('\n');

test('a report that is the last thing said, or its start, is its echo', () => {
  const short = 'Done:\n\n- a\n- b';
  assert.equal(echo(short, [line('before'), line(short)]), 1);
  const long = notes(300);
  assert.ok(long.length > MAX_TEXT);
  assert.equal(echo(long.slice(0, MAX_TEXT), [line(long)]), 0);
});

test('the verdict of a brigade is the echo of what the pass said', () => {
  const short = 'All good.\n\nVERDICT: approved';
  assert.equal(echo(verdictReport(short, 0), [line('cooked'), line(short)]), 1);
  for (const [word, round, start] of [['approved', 0, 'Approved'], ['changes', 2, 'NOT approved']] as const) {
    const said = `${notes(300)}\n\nVERDICT: ${word}`;
    const report = verdictReport(said, round);
    assert.ok(report.startsWith(start), report.slice(0, 40));
    assert.equal(report.length, MAX_TEXT);
    assert.equal(echo(report, [line(said)]), 0);
  }
});

test('a verdict quoted on the way, and what follows the last word, change nothing', () => {
  const said = 'Last time I wrote:\n> VERDICT: changes\nNow it is fixed.\n\nVERDICT: approved';
  assert.equal(echo(verdictReport(said, 1), [line(said), line('Bash ls', 'tool'), line('passe: approved', 'pass')]), 0);
});

test('anything else is shown as it was said', () => {
  assert.equal(echo('the report', [line('the report'), line('and one more thing')]), -1);
  assert.equal(echo('', [line('x')]), -1);
  assert.equal(echo('x', []), -1);
  assert.equal(echo('Done.', [line('Done. But one more thing is open.')]), -1);
});
