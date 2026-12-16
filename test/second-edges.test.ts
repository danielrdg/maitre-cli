// The second review when something goes wrong: each failure, the limits, and a supervisor that restarts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { archive, spawnCommis } from '../src/crew.js';
import { readRoom, updateRoom } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { ROOT, until, type Sandbox } from './sandbox.js';
import { BASE, go, noStart, roles, setup, text } from './second-kit.js';

const failures: [string, string, RegExp][] = [
  ['codex-login', 'a login that is missing', /codex exited with code 1: 401 Unauthorized/],
  ['codex-limit', 'a usage limit', /codex exited with code 1: You have reached your usage limit/],
  ['codex-timeout', 'a timeout', /timed out after 0\.01 minutes/],
  ['codex-badjson', 'JSON that does not parse', /the answer was not valid/],
  ['codex-empty', 'exit code 0 with no answer', /codex gave no answer/],
  ['codex-sandbox', 'a sandbox that cannot start', /codex exited with code 1: bwrap/],
  ['codex-changes-empty', 'CHANGES with no objection', /the answer was not valid/],
  ['codex-unable', 'UNABLE', /Codex said it could not review/],
  ['codex-bad-status', 'a status that does not exist', /the answer was not valid/],
  ['codex-bad-id', 'an id with a line break', /the answer was not valid/],
  ['missing', 'no codex at all', /codex was not found/],
];
for (const [mode, what, why] of failures) {
  test(`${what}: the review is skipped, the approval stands`, async () => {
    // Only the case that needs it gets a timeout shorter than a slow machine takes to start a process.
    const s = setup(mode === 'codex-timeout' ? { timeoutMinutes: 0.01 } : {});
    if (mode === 'missing') s.env.MAITRE_CLI_CODEX = join(s.home, 'no-such-codex');
    try {
      const r = await go(s, `[fake:${mode === 'missing' ? 'codex-approve' : mode}] task`);
      assert.match(text(r), /^Approved at the pass after 1 review\.\nSecond review \(codex\) did not happen: /);
      assert.match(text(r), why);
      assert.equal(r.approval!.head, s.git('rev-parse', 'crew/app-job'));
      assert.deepEqual(roles(s), BASE);
      assert.equal(r.failure, undefined);
      assert.equal(r.phase, 'reported');
    } finally {
      s.done();
    }
  });
}

test('a Codex that ignores SIGTERM is cut at the timeout, and the report does not wait for it', async () => {
  const s = setup({ timeoutMinutes: 0.01 });
  try {
    const at = Date.now();
    const r = await go(s, '[fake:codex-stubborn] task');
    assert.match(text(r), /did not happen: timed out/);
    assert.ok(Date.now() - at < 10_000);
  } finally {
    s.done();
  }
});

test('a diff over the limit is cut, and says so', async () => {
  const s = setup();
  try {
    await go(s, '[fake:codex-big] task');
    assert.equal(s.codexCalls().length, 2);
    assert.match(s.codexCalls()[0]!.prompt, /The diff was cut at 200000 characters\./);
  } finally {
    s.done();
  }
});

test('a diff that cannot be read means no call, and the approval stands', async () => {
  const s = setup();
  try {
    const r = await go(s, '[fake:codex-approve] task', (room) => updateRoom(room, () => ({ base: '0'.repeat(40) }), s.env));
    assert.equal(s.codexCalls().length, 0);
    assert.match(text(r), /did not happen: the diff could not be read/);
    assert.ok(r.approval);
  } finally {
    s.done();
  }
});

test('the biggest answer still has every id and status in a report cut at 4000', async () => {
  const s = setup();
  try {
    const r = await go(s, '[fake:codex-huge] task');
    assert.ok(text(r).length <= 4000);
    for (let i = 0; i < 10; i++) assert.ok(text(r).includes(`huge-id-${String(i).padStart(7, '0')} [${['open', 'fixed', 'withdrawn'][i % 3]}]`), String(i));
    assert.match(text(r), /2 more were dropped\./);
  } finally {
    s.done();
  }
});

test('the first call is counted in the record before Codex starts', async () => {
  const s = setup();
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: '[fake:codex-slow] task', cwd: s.repo, brigade: true }, s.env, noStart);
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => s.codexCalls().length === 1, 'the first call');
    assert.equal(readRoom(r.room, s.env)!.brigade!.second!.calls, 1);
    assert.equal(readRoom(r.room, s.env)!.phase, 'working');
    await until(() => readRoom(r.room, s.env)!.phase === 'reported', 'the report');
    archive(r.room, { discard: true }, s.env);
    await done;
  } finally {
    s.done();
  }
});

test('the second call is counted in the record before Codex starts', async () => {
  const s = setup();
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: '[fake:codex-slow-judge] task', cwd: s.repo, brigade: true }, s.env, noStart);
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => s.codexCalls().length === 2, 'the second call');
    assert.equal(readRoom(r.room, s.env)!.brigade!.second!.calls, 2);
    await until(() => readRoom(r.room, s.env)!.phase === 'reported', 'the report');
    archive(r.room, { discard: true }, s.env);
    await done;
  } finally {
    s.done();
  }
});

test('a room archived with --discard during the call gets no report and no new Claude turn', async () => {
  const s = setup();
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: '[fake:codex-slow] task', cwd: s.repo, brigade: true }, s.env, noStart);
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => s.codexCalls().length === 1, 'the call');
    const turns = s.calls().length;
    archive(r.room, { discard: true }, s.env);
    await done;
    assert.equal(readRoom(r.room, s.env)!.report, undefined);
    assert.equal(s.calls().length, turns);
  } finally {
    s.done();
  }
});

// A supervisor that died in the middle and was relinked: the record says what was already done.
const planted = (s: Sandbox, room: string, second: Record<string, unknown>) =>
  updateRoom(room, () => ({ brigade: { stage: 'review', round: 0, plan: 'p', sessions: {}, second: { calls: 0, objections: [], head: 'unknown', status: 'unknown', passed: 'Approved at the pass after 1 review.\n\nok', owed: false, ...second } as never } }), s.env);

test('after a restart, a call that was started is not made again', async () => {
  const s = setup();
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: 'task', cwd: s.repo, brigade: true }, s.env, noStart);
    planted(s, r.room, { next: 'ask', calls: 1 });
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => readRoom(r.room, s.env)!.phase === 'reported', 'the report');
    const rec = readRoom(r.room, s.env)!;
    archive(r.room, { discard: true }, s.env);
    await done;
    assert.equal(s.codexCalls().length, 0);
    assert.match(text(rec), /did not happen: the supervisor stopped during the call; it is not repeated/);
    assert.equal(s.calls().length, 0);
  } finally {
    s.done();
  }
});

test('after a restart, a judging that was started is not repeated, and the objections stay open', async () => {
  const s = setup();
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: 'task', cwd: s.repo, brigade: true }, s.env, noStart);
    // The worktree is at the commit of the repository, so the work is unchanged.
    const head = s.git('rev-parse', 'HEAD');
    const objection = { id: 'c1', file: 'a.ts', line: 1, problem: 'p', evidence: 'e', status: 'open' };
    planted(s, r.room, { next: 'judge', calls: 2, thread: 'thr-1', objections: [objection], reply: 'r', head, status: '' });
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => readRoom(r.room, s.env)!.phase === 'reported', 'the report');
    const rec = readRoom(r.room, s.env)!;
    archive(r.room, { discard: true }, s.env);
    await done;
    assert.equal(s.codexCalls().length, 0);
    assert.match(text(rec), /- c1 \[open\]/);
    assert.match(text(rec), /the reply was not judged/);
  } finally {
    s.done();
  }
});

test('the code never asks Codex for more than a read-only sandbox', () => {
  const src = readFileSync(join(ROOT, 'src', 'codex.ts'), 'utf8');
  assert.doesNotMatch(src, /danger-full-access|dangerously|--full-auto|--yolo|workspace-write/);
});
