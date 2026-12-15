import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openChef } from '../src/chef.js';
import { adopt, answer, archive, crewTree, diagnose, relink, spawnCommis } from '../src/crew.js';
import { pendingWork } from '../src/git.js';
import { alive } from '../src/proc.js';
import { createRoom, readRoom, updateRoom, type Room } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { sandbox, until, type Sandbox } from './sandbox.js';

const noStart = () => {};
const spawn = (s: Sandbox, name: string, brief: string): Room => spawnCommis({ chef: 'app', name, brief, cwd: s.repo }, s.env, noStart);
const room = (s: Sandbox, name: string) => readRoom(name, s.env)!;

function setup(coolMinutes = 0): Sandbox {
  const s = sandbox();
  s.config({ crew: { coolMinutes, retries: 0 } });
  openChef('app', s.env);
  return s;
}

test('a commis runs in its own worktree, reports and is archived after cooling', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'patch', '[fake:report] fix the parser');
    assert.equal(r.parent, 'app');
    assert.equal(r.branch, 'crew/app-patch');
    assert.ok(existsSync(r.worktree!));
    await supervise(r.room, s.env);
    const after = room(s, r.room);
    assert.equal(after.report?.text, 'patched the parser, tests pass');
    assert.ok(after.archivedAt, 'archived');
    assert.ok(!existsSync(r.worktree!), 'worktree removed');
    const call = s.calls().find((c) => c.prompt)!;
    assert.equal(call.room, 'app-patch');
    assert.ok(call.args.includes('stream-json'));
    assert.match(call.prompt!, /fix the parser/);
  } finally {
    s.done();
  }
});

test('without a crew report, the last message stands in; it cools before it is archived', async () => {
  const s = setup(60);
  try {
    const r = spawn(s, 'quiet', 'say hi');
    const run = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => room(s, r.room).phase === 'reported', 'the report');
    assert.equal(room(s, r.room).report?.text, 'hi there');
    assert.equal(crewTree(s.env).chefs[0]!.children[0]!.state, 'reported');
    archive(r.room, {}, s.env);
    await run;
  } finally {
    s.done();
  }
});

test('uncommitted work keeps it napping', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'wip', '[fake:dirty]');
    const run = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => room(s, r.room).phase === 'napping', 'a nap');
    assert.match(room(s, r.room).napReason!, /uncommitted changes \(1 file\)/);
    assert.throws(() => archive(r.room, {}, s.env), /pending work/);
    assert.ok(existsSync(join(r.worktree!, 'work.txt')));
    archive(r.room, { discard: true }, s.env);
    await run;
    assert.ok(!existsSync(r.worktree!));
  } finally {
    s.done();
  }
});

test('an unpushed commit keeps it napping until it is merged', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'done', '[fake:commit]');
    const run = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => room(s, r.room).phase === 'napping', 'a nap');
    assert.equal(room(s, r.room).napReason, '1 commit not pushed');
    s.git('merge', '-q', r.branch!);
    await run;
    assert.ok(room(s, r.room).archivedAt);
  } finally {
    s.done();
  }
});

test('a pushed commit waits while its PR is open or cannot be checked', async () => {
  const s = setup(60);
  try {
    const r = spawn(s, 'pr', '[fake:commit]');
    const run = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => room(s, r.room).phase === 'reported', 'the report');
    // Stands in for a push: a remote-tracking ref that has the commit.
    s.git('update-ref', 'refs/remotes/origin/crew', r.branch!);
    const rec = room(s, r.room);
    assert.equal(pendingWork(rec, () => ({ open: [7] })), 'PR #7 is open');
    assert.match(pendingWork(rec, () => 'unknown')!, /could not check/);
    assert.equal(pendingWork(rec, () => ({ open: [] })), undefined);
    archive(r.room, { discard: true }, s.env);
    await run;
  } finally {
    s.done();
  }
});

test('a question blocks it; the answer resumes the same session', async () => {
  const s = setup(60);
  try {
    const r = spawn(s, 'db', '[fake:ask]');
    await supervise(r.room, s.env);
    assert.equal(room(s, r.room).phase, 'asking');
    assert.equal(room(s, r.room).question, 'Postgres or SQLite?');
    assert.equal(crewTree(s.env).chefs[0]!.children[0]!.state, 'blocked');
    assert.throws(() => relink(r.room, {}, s.env, noStart), /waiting for your answer/);
    assert.equal(room(s, r.room).question, 'Postgres or SQLite?');
    const session = readRoom(r.room, s.env)!.sessionId!;
    answer(r.room, 'SQLite', s.env, noStart);
    const run = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => room(s, r.room).phase === 'reported', 'the report');
    const last = s.calls().filter((c) => c.prompt !== undefined).at(-1)!;
    assert.equal(last.prompt, 'SQLite');
    assert.equal(last.args[last.args.indexOf('--resume') + 1], session);
    archive(r.room, {}, s.env);
    await run;
  } finally {
    s.done();
  }
});

test('an API error leaves it failed, with the reason', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'x', '[fake:overloaded]');
    await supervise(r.room, s.env);
    assert.equal(room(s, r.room).failure?.kind, 'server');
    const [group] = diagnose(crewTree(s.env));
    assert.equal(group!.findings[0]!.fix, 'maitre-cli crew relink app-x');
  } finally {
    s.done();
  }
});

test('a chef keeps its crew: no archive, no depth two', () => {
  const s = setup();
  try {
    const r = spawn(s, 'a', 'x');
    updateRoom('app', () => ({ chefPid: undefined }), s.env);
    assert.throws(() => archive('app', {}, s.env), /open crew \(app-a\)/);
    assert.throws(() => spawnCommis({ chef: r.room, name: 'b', brief: 'x', cwd: s.repo }, s.env, noStart), /itself a commis/);
    assert.throws(() => spawn(s, 'a', 'x'), /already open/);
    assert.throws(() => spawnCommis({ chef: 'nobody', name: 'b', brief: 'x', cwd: s.repo }, s.env, noStart), /no open room/);
    assert.throws(() => spawn(s, '../evil', 'x'), /invalid name/);
  } finally {
    s.done();
  }
});

test('ghosts and orphans come with the fix', () => {
  const s = setup();
  try {
    spawn(s, 'a', 'x');
    createRoom({ room: 'lost', parent: 'gone', createdAt: 1, phase: 'asking' }, s.env);
    const findings = diagnose(crewTree(s.env)).flatMap((g) => g.findings);
    assert.deepEqual(findings.map((f) => f.fix), ['maitre-cli crew relink app-a', 'maitre-cli crew adopt lost --into app']);
    assert.equal(adopt('lost', 'app', s.env), 'lost now belongs to app');
    assert.equal(crewTree(s.env).orphans.length, 0);
    assert.throws(() => adopt('app', 'app', s.env), /own chef/);
    assert.equal(relink('app-a', {}, s.env, noStart), 'app-a restarted');
  } finally {
    s.done();
  }
});

test('end to end: the CLI starts a detached supervisor that finishes on its own', async () => {
  const s = setup();
  try {
    const started = s.cli('crew', 'spawn', 'e2e', '--chef', 'app', '--brief', 'say hi', '--solo');
    assert.equal(started.code, 0, started.err);
    await until(() => room(s, 'app-e2e').archivedAt !== undefined, 'the supervisor to archive it');
    assert.equal(room(s, 'app-e2e').report?.text, 'hi there');
    const shown = s.cli('crew', 'show', 'app-e2e');
    assert.match(shown.out, /archived[^]*report\n+hi there/, shown.err);
  } finally {
    s.done();
  }
});

test('spawn returns while the commis keeps running, and discard stops both processes', async () => {
  const s = setup();
  try {
    const before = Date.now();
    // The CLI's output is a pipe here: a supervisor that inherited it would keep this call waiting.
    const started = s.cli('crew', 'spawn', 'slow', '--chef', 'app', '--brief', '[fake:slow]');
    assert.equal(started.code, 0, started.err);
    assert.ok(Date.now() - before < 20_000, 'spawn did not wait for the commis');
    await until(() => room(s, 'app-slow').claudePid !== undefined, 'claude to start');
    const { supervisor, claudePid } = room(s, 'app-slow');
    const gone = s.cli('crew', 'archive', 'app-slow', '--discard');
    assert.equal(gone.code, 0, gone.err);
    await until(() => !alive(supervisor!.pid) && !alive(claudePid), 'both processes to stop', 10_000);
  } finally {
    s.done();
  }
});

test('the CLI: tree, doctor, usage errors', () => {
  const s = setup();
  try {
    assert.match(s.cli('crew').out, /app/);
    assert.equal(s.cli('crew', 'doctor').code, 0);
    assert.equal(s.cli('crew', 'nope').code, 2);
    assert.match(s.cli('crew', 'report', 'x').err, /not inside/);
    assert.equal(s.cli('crew', '--watch').code, 0);
  } finally {
    s.done();
  }
});
