import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RoomHeader, RoomPanel, TalkItem } from '../src/api';
import { roomUpdate, Sent } from '../src/updates';

const header = { room: 'a', detail: 'asks: which?' } as RoomHeader;
const panel: RoomPanel = { kind: 'ask', text: 'which?' };
const line = { text: 'hm' } as TalkItem;

test('the same crew is sent once', () => {
  const sent = new Sent();
  assert.equal(sent.changed('crew', { badge: 1 }), true);
  assert.equal(sent.changed('crew', { badge: 1 }), false);
  assert.equal(sent.changed('crew', { badge: 2 }), true);
});

test('an unchanged panel is not sent again while the talk still comes through', () => {
  const sent = new Sent();
  assert.deepEqual(roomUpdate(sent, 'a', header, panel, []), { header, panel, lines: [] });
  assert.deepEqual(roomUpdate(sent, 'a', header, panel, [line]), { lines: [line] });
  const next: RoomPanel = { kind: 'ask', text: 'and now?' };
  assert.deepEqual(roomUpdate(sent, 'a', header, next, []), { panel: next, lines: [] });
  sent.forget('a');
  assert.deepEqual(roomUpdate(sent, 'a', header, next, []), { header, panel: next, lines: [] });
});
