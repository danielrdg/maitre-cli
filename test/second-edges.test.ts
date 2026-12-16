// The second review when something goes wrong: each failure, the limits, and a supervisor that restarts. The rooms are
// planted at the moment the review begins, so that no test pays for the four Claude turns before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { archive } from '../src/crew.js';
import { alive } from '../src/proc.js';
import { readRoom, updateRoom } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { ROOT, until } from './sandbox.js';
import { finish, plant, setup, text } from './second-kit.js';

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
      const r = await finish(s, plant(s, `[fake:${mode === 'missing' ? 'codex-approve' : mode}] task`).room);
      assert.match(text(r), /^Approved at the pass after 1 review\.\nSecond review \(codex\) did not happen: /);
      assert.match(text(r), why);
      assert.equal(r.approval!.head, s.git('rev-parse', 'crew/app-job'));
      // No station was asked anything: the pass's approval stands as it was.
      assert.equal(s.calls().length, 0);
      assert.equal(r.failure, undefined);
      assert.equal(r.phase, 'reported');
    } finally {
      s.done();
    }
  });
}

test('a Codex that ignores SIGTERM is cut at the timeout, reported at once, and killed for good', async () => {
  // Long enough for a slow machine to start the fake and for it to install its handler.
  const s = setup({ timeoutMinutes: 0.1 });
  try {
    const r = plant(s, '[fake:codex-stubborn] task');
    const at = Date.now();
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => ['reported', 'failed', 'asking'].includes(readRoom(r.room, s.env)!.phase!), 'the report');
    const took = Date.now() - at;
    const rec = readRoom(r.room, s.env)!;
    assert.match(text(rec), /did not happen: timed out/);
    // The fake sleeps 60 s; a report that waited for it would be far past this.
    assert.ok(took < 30_000, `the report took ${took} ms`);
    // The fake said its SIGTERM handler was installed, so the SIGTERM was ignored for real.
    const { pid } = JSON.parse(readFileSync(join(s.env.CODEX_HOME!, 'stubborn.json'), 'utf8')) as { pid: number };
    if (process.platform !== 'win32') {
      // The report did not wait for the process: the SIGKILL comes two seconds after the timeout.
      assert.ok(alive(pid), 'the report waited for the process to end');
      // Checked before the archive: archive --discard would stop the process itself and hide a missing SIGKILL.
      await until(() => !alive(pid), 'the stubborn process to be killed', 6_000);
    }
    archive(r.room, { discard: true }, s.env);
    await done;
  } finally {
    s.done();
  }
});

test('a diff over the limit is cut, and says so', async () => {
  const s = setup();
  try {
    const r = plant(s, '[fake:codex-big] task', {}, { 'work.txt': 'done\n', 'big.txt': 'x'.repeat(1.5 * 1024 * 1024) + '\n' });
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => s.codexCalls().length === 1, 'the call');
    archive(r.room, { discard: true }, s.env);
    await done;
    assert.match(s.codexCalls()[0]!.prompt, /The diff was cut at 200000 characters\./);
  } finally {
    s.done();
  }
});

test('a diff that cannot be read means no call, and the approval stands', async () => {
  const s = setup();
  try {
    const r = plant(s, '[fake:codex-approve] task');
    updateRoom(r.room, () => ({ base: '0'.repeat(40) }), s.env);
    const rec = await finish(s, r.room);
    assert.equal(s.codexCalls().length, 0);
    assert.match(text(rec), /did not happen: the diff could not be read/);
    assert.ok(rec.approval);
  } finally {
    s.done();
  }
});

test('the biggest answer still has every id and status in a report cut at 4000', async () => {
  const s = setup();
  try {
    const objections = Array.from({ length: 10 }, (_, i) => ({ id: `huge-id-${String(i).padStart(7, '0')}`, file: 'f'.repeat(200), line: 1, problem: 'p'.repeat(2000), evidence: 'e'.repeat(2000), status: 'open' as const }));
    const r = await finish(s, plant(s, 'task', { next: 'judge', calls: 1, thread: 'thr-1', objections, dropped: 2, reply: '[fake:codex-huge] reply' }).room);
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
    const r = plant(s, '[fake:codex-slow] task');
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

const open = { id: 'c1', file: 'a.ts', line: 1, problem: 'p', evidence: 'e', status: 'open' as const };

test('the second call is counted in the record before Codex starts', async () => {
  const s = setup();
  try {
    const r = plant(s, 'task', { next: 'judge', calls: 1, thread: 'thr-1', objections: [open], reply: '[fake:codex-slow-judge] reply' });
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => s.codexCalls().length === 1, 'the second call');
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
    const r = plant(s, '[fake:codex-slow] task');
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => s.codexCalls().length === 1, 'the call');
    archive(r.room, { discard: true }, s.env);
    await done;
    assert.equal(readRoom(r.room, s.env)!.report, undefined);
    assert.equal(s.calls().length, 0);
  } finally {
    s.done();
  }
});

test('after a restart, a call that was started is not made again', async () => {
  const s = setup();
  try {
    const rec = await finish(s, plant(s, 'task', { next: 'ask', calls: 1 }).room);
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
    const rec = await finish(s, plant(s, 'task', { next: 'judge', calls: 2, thread: 'thr-1', objections: [open], reply: 'r' }).room);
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
