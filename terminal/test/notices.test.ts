import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crewTree } from '../../src/crew.js';
import { updateRoom, type Room } from '../../src/rooms.js';
import { Notices } from '../src/notices';
import { crew } from './crew-fixture';

test('each question, failure and report is told once', () => {
  const c = crew();
  try {
    const notices = new Notices();
    const look = () => notices.update(crewTree(c.env)).map((n) => `${n.kind} ${n.room}`);
    const set = (room: string, more: Partial<Room>) => updateRoom(room, () => more, c.env);
    // What was there when the app opened is not announced.
    assert.deepEqual(look(), []);

    set('shop-work', { phase: 'asking', question: 'which?' });
    assert.deepEqual(look(), ['ask shop-work']);
    assert.deepEqual(look(), []);

    // Answered, then the same question again.
    set('shop-work', { phase: 'working', question: undefined });
    assert.deepEqual(look(), []);
    set('shop-work', { phase: 'asking', question: 'which?' });
    assert.deepEqual(look(), ['ask shop-work']);

    // Two rooms failing with the same words are two events.
    set('shop-work', { phase: 'failed', question: undefined, failure: { kind: 'error', text: 'same' } });
    set('shop-ask', { phase: 'failed', question: undefined, failure: { kind: 'error', text: 'same' } });
    assert.deepEqual(look().sort(), ['fail shop-ask', 'fail shop-work']);

    set('shop-work', { phase: 'reported', failure: undefined, report: { at: 1, text: 'ok' } });
    assert.deepEqual(look(), ['report shop-work']);
    set('shop-work', { phase: 'napping' });
    assert.deepEqual(look(), []);
  } finally {
    c.done();
  }
});
