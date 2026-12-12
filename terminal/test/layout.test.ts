import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowSize } from '../src/layout';

test('the window keeps its size on a big screen', () => {
  assert.deepEqual(windowSize({ width: 1920, height: 1040 }), { width: 1200, height: 760 });
});

test('the window is shorter than the work area, so its bottom edge is on the screen', () => {
  const size = windowSize({ width: 1220, height: 740 });
  assert.ok(size.height < 740);
  assert.deepEqual(size, { width: 1200, height: 692 });
});
