// The commis of a chef in the order they matter to the user. Only types are imported.
import type { State } from '../../src/crew.js';
import type { CommisGroup, CommisItem, GroupKey } from './api';

export const GROUPS: readonly { key: GroupKey; label: string }[] = [
  { key: 'needs', label: 'needs you' },
  { key: 'working', label: 'working' },
  { key: 'queued', label: 'queued' },
  { key: 'finished', label: 'finished' },
];

// Open and away are states of a chef; they are here so that no state is without a group.
const OF: Record<State, GroupKey> = {
  blocked: 'needs',
  failed: 'needs',
  // Its supervisor is gone, so it waits for a restart.
  ghost: 'needs',
  orphan: 'needs',
  working: 'working',
  open: 'working',
  starting: 'queued',
  reported: 'finished',
  napping: 'finished',
  away: 'finished',
};

export const groupOf = (state: State): GroupKey => OF[state];

// Only the groups that hold something, each in the order the commis came in.
export const groupCommis = (items: CommisItem[]): CommisGroup[] =>
  GROUPS.map((g) => ({ ...g, items: items.filter((i) => groupOf(i.state as State) === g.key) })).filter((g) => g.items.length > 0);
