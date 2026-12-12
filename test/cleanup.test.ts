import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { say, talkFile } from '../src/brigade.js';
import { openChef } from '../src/chef.js';
import { archive, logFile, prune, spawnCommis } from '../src/crew.js';
import { readRoom, roomFile, updateRoom, type Room } from '../src/rooms.js';
import { sandbox, type Sandbox } from './sandbox.js';

const noStart = () => {};
const none = () => ({ open: [] });
function setup(crew: Record<string, unknown> = {}): Sandbox {
  const s = sandbox();
  s.config({ crew });
  openChef('app', s.env);
  return s;
}
const spawn = (s: Sandbox, name: string): Room => spawnCommis({ chef: 'app', name, brief: 'x', cwd: s.repo }, s.env, noStart);
const has = (s: Sandbox, branch: string) => s.git('branch', '--list', branch) !== '';
// A commit made by the commis in its worktree.
function work(s: Sandbox, r: Room): void {
  writeFileSync(join(r.worktree!, `${r.room}.txt`), 'done\n');
  s.git('-C', r.worktree!, 'add', '.');
  s.git('-C', r.worktree!, 'commit', '-q', '-m', 'work');
}

test('archiving removes the branch when it holds no commit of its own', () => {
  const s = setup();
  try {
    const idle = spawn(s, 'idle');
    assert.match(archive(idle.room, { prCheck: none }, s.env), /branch crew\/app-idle removed/);
    assert.ok(!has(s, 'crew/app-idle'));

    const merged = spawn(s, 'merged');
    work(s, merged);
    assert.throws(() => archive(merged.room, { prCheck: none }, s.env), /1 commit not pushed/);
    s.git('merge', '-q', 'crew/app-merged');
    assert.match(archive(merged.room, { prCheck: none }, s.env), /removed/);
    assert.ok(!has(s, 'crew/app-merged'));
    assert.match(s.git('log', '--oneline', 'main'), /work/);
  } finally {
    s.done();
  }
});

test('a branch that was pushed goes too, and the remote keeps it', () => {
  const s = setup();
  try {
    const remote = join(dirname(s.repo), 'remote.git');
    s.git('init', '-q', '--bare', remote);
    s.git('remote', 'add', 'origin', remote);
    const r = spawn(s, 'pushed');
    work(s, r);
    s.git('-C', r.worktree!, 'push', '-q', 'origin', 'crew/app-pushed');
    assert.match(archive(r.room, { prCheck: none }, s.env), /removed/);
    assert.ok(!has(s, 'crew/app-pushed'));
    assert.match(s.git('ls-remote', '--heads', 'origin'), /crew\/app-pushed/);
  } finally {
    s.done();
  }
});

test('the branch stays after --discard, and always with keepBranches', () => {
  const s = setup();
  try {
    const dropped = spawn(s, 'dropped');
    work(s, dropped);
    assert.match(archive(dropped.room, { discard: true }, s.env), /branch crew\/app-dropped kept/);
    assert.ok(has(s, 'crew/app-dropped'));
    s.config({ crew: { keepBranches: true } });
    const idle = spawn(s, 'idle');
    assert.match(archive(idle.room, { prCheck: none }, s.env), /kept/);
    assert.ok(has(s, 'crew/app-idle'));
  } finally {
    s.done();
  }
});

test('prune forgets rooms archived long ago: record, talk and log', () => {
  const s = setup();
  try {
    const day = 86_400_000;
    const files = (name: string) => [roomFile(name, s.env), talkFile(name, s.env), logFile(name, s.env)];
    for (const name of ['old', 'recent', 'live']) {
      const r = spawn(s, name);
      say(r.room, { role: 'commis', kind: 'say', text: 'hi' }, s.env);
      mkdirSync(dirname(logFile(r.room, s.env)), { recursive: true });
      writeFileSync(logFile(r.room, s.env), 'log\n');
      if (name !== 'live') archive(r.room, { prCheck: none }, s.env);
    }
    updateRoom('app-old', () => ({ archivedAt: Date.now() - 31 * day }), s.env);
    const tmp = join(dirname(roomFile('x', s.env)), 'app-old.json.1.abc.tmp');
    const fresh = join(dirname(roomFile('x', s.env)), 'app-live.json.2.def.tmp');
    writeFileSync(tmp, '{}');
    writeFileSync(fresh, '{}');
    utimesSync(tmp, new Date(Date.now() - 2 * day), new Date(Date.now() - 2 * day));

    assert.deepEqual(prune(s.env, 0), []);
    assert.ok(files('app-old').every((f) => existsSync(f)));
    assert.match(s.cli('crew', 'prune').out, /^forgot 1 room archived more than 30 days ago: app-old\n$/);
    assert.ok(files('app-old').every((f) => !existsSync(f)));
    assert.ok([...files('app-recent'), ...files('app-live'), fresh].every((f) => existsSync(f)));
    assert.ok(!existsSync(tmp));
    assert.equal(readRoom('app', s.env)!.archivedAt, undefined);
    assert.match(s.cli('crew', 'prune', '--days', '0').out, /nothing is ever forgotten/);
    assert.equal(s.cli('crew', 'prune', '--days', 'soon').code, 2);
  } finally {
    s.done();
  }
});

test('opening a chef prunes by itself', () => {
  const s = setup({ keepDays: 1 });
  try {
    const r = spawn(s, 'old');
    archive(r.room, { prCheck: none }, s.env);
    updateRoom(r.room, () => ({ archivedAt: Date.now() - 2 * 86_400_000 }), s.env);
    assert.equal(s.cli('claude', '--room', 'other').code, 0);
    assert.ok(!existsSync(roomFile(r.room, s.env)));
  } finally {
    s.done();
  }
});
