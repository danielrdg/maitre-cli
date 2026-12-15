import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeGates, PROTECTED, protectedHits, type GateInput } from '../src/gates.js';
import { ROOT } from './sandbox.js';

const ok: GateInput = { merge: true, checks: [{ name: 'test', bucket: 'pass' }], head: 'a'.repeat(40), approved: 'a'.repeat(40), unresolved: 0, files: ['src/view.ts', 'test/view.test.ts'] };

test('a pull request that holds every gate has no failure', () => {
  assert.deepEqual(mergeGates(ok), []);
});

// Each gate alone: exactly one failure, and it names the gate.
const alone: [string, Partial<GateInput>, RegExp][] = [
  ['improve.merge is false', { merge: false }, /^improve\.merge/],
  ['there is no check', { checks: [] }, /^checks: the pull request has none/],
  ['a check is pending', { checks: [{ name: 'a', bucket: 'pass' }, { name: 'b', bucket: 'pending' }] }, /^checks: 1 not succeeded \(b pending\)/],
  ['a check failed', { checks: [{ name: 'b', bucket: 'fail' }] }, /^checks: 1 not succeeded \(b fail\)/],
  ['a check was skipped', { checks: [{ name: 'a', bucket: 'pass' }, { name: 'b', bucket: 'skipping' }] }, /^checks: 1 not succeeded \(b skipping\)/],
  ['a check has a bucket nobody knows', { checks: [{ name: 'b', bucket: 'neutral-ish' }] }, /^checks: 1 not succeeded/],
  ['a commit came after the approval', { head: 'b'.repeat(40) }, /^head: /],
  ['a review thread is open', { unresolved: 1 }, /^review threads: 1 unresolved/],
  ['the threads could not be read', { unresolved: 'unknown' }, /^review threads: could not read them all/],
  ['the changed files could not be read', { files: 'unknown' }, /^protected files: the changed files could not be read/],
  ['a protected file changed', { files: ['src/view.ts', 'src/checks.ts'] }, /^protected files: src\/checks\.ts/],
];
for (const [what, change, message] of alone) {
  test(`gate alone: ${what}`, () => {
    const failed = mergeGates({ ...ok, ...change });
    assert.equal(failed.length, 1, failed.join(' | '));
    assert.match(failed[0]!, message);
  });
}

test('protected files are found by their path, however it is written', () => {
  const hit = (f: string) => assert.deepEqual(protectedHits([f]), [f], f);
  for (const f of ['src/checks.ts', 'src/gates.ts', 'roles/x.md', '.github/workflows/test.yml', '.claude/settings.json', '.mcp.json', 'package.json', 'terminal/package-lock.json', 'SRC\\Supervisor.ts', './src/config.ts', 'src/rooms.ts', 'src/cli.ts', 'test/gates.test.ts', '.github/workflows/tëst.yml']) hit(f);
  assert.deepEqual(protectedHits(['src/view.ts', 'README.md', 'test/view.test.ts', 'terminal/src/view.ts']), []);
});

test('everything protected exists, except two paths that this repository does not have yet', () => {
  const notYet = ['.claude/', '.mcp.json'];
  for (const p of PROTECTED.filter((x) => !notYet.includes(x))) assert.ok(existsSync(join(ROOT, p)), p);
  // The file with the list is on the list.
  assert.ok(PROTECTED.includes('src/gates.ts'));
});

test('the code that merges never forces, bypasses or skips', () => {
  for (const f of ['src/improve.ts', 'src/gates.ts']) assert.doesNotMatch(readFileSync(join(ROOT, f), 'utf8'), /--force|force-with-lease|--admin|--no-verify/, f);
});
