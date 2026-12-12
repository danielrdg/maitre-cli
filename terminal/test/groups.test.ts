import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../../src/crew.js';
import type { CommisItem } from '../src/api';
import { groupCommis, groupOf } from '../src/groups';

test('every state has its group', () => {
  const states: Record<State, string> = { blocked: 'needs', failed: 'needs', ghost: 'needs', orphan: 'needs', working: 'working', open: 'working', starting: 'queued', reported: 'finished', napping: 'finished', away: 'finished' };
  for (const [state, group] of Object.entries(states)) assert.equal(groupOf(state as State), group, state);
});

test('the groups come in the order they matter, each in the order given, and none empty', () => {
  const item = (name: string, state: State) => ({ name, state }) as CommisItem;
  const groups = groupCommis([item('a', 'reported'), item('b', 'working'), item('c', 'failed'), item('d', 'napping'), item('e', 'blocked'), item('f', 'starting')]);
  assert.deepEqual(groups.map((g) => [g.label, g.items.map((i) => i.name).join('')]), [['needs you', 'ce'], ['working', 'b'], ['queued', 'f'], ['finished', 'ad']]);
  assert.deepEqual(groupCommis([item('a', 'working')]).map((g) => g.key), ['working']);
  assert.deepEqual(groupCommis([]), []);
});
