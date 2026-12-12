import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { until } from '../../test/sandbox.js';
import { watchCrew } from '../src/watcher';

test('a rooms folder made later is noticed, and nothing is said after stop', async () => {
  const state = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  let calls = 0;
  const stop = watchCrew(state, () => calls++, { pollMs: 50, debounceMs: 10 });
  try {
    mkdirSync(join(state, 'rooms'));
    writeFileSync(join(state, 'rooms', 'a.json'), '{}');
    await until(() => calls > 0, 'a change');
    stop();
    const before = calls;
    writeFileSync(join(state, 'rooms', 'b.json'), '{}');
    await sleep(300);
    assert.equal(calls, before);
  } finally {
    stop();
    rmSync(state, { recursive: true, force: true });
  }
});

test('a write is noticed without waiting for the poll', async () => {
  const state = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  mkdirSync(join(state, 'talk'));
  let calls = 0;
  const stop = watchCrew(state, () => calls++, { pollMs: 3_600_000, debounceMs: 10 });
  try {
    // Written again until seen: macOS starts to watch a moment after it is asked.
    await until(() => {
      writeFileSync(join(state, 'talk', 'a.jsonl'), 'x\n');
      return calls > 0;
    }, 'a watched change');
  } finally {
    stop();
    rmSync(state, { recursive: true, force: true });
  }
});
