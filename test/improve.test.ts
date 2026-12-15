import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openChef } from '../src/chef.js';
import { archive } from '../src/crew.js';
import { changeFriction, frictionOf, recordFriction } from '../src/friction.js';
import { git } from '../src/git.js';
import { defaultRun, eligible, improveBrief, selfClone, startImprovement, type Run } from '../src/improve.js';
import { sandbox, type Sandbox } from './sandbox.js';

const noStart = () => {};

// A clone of maitre-cli: its origin is a bare repository on this machine, it has an installed compiler
// (a stand-in), and its checkout is on main.
function setup(chef = 'app'): { s: Sandbox; calls: string[][]; run: Run; origin: string } {
  const s = sandbox();
  const origin = join(s.home, '..', 'origin.git');
  mkdirSync(join(s.repo, 'node_modules', 'typescript', 'bin'), { recursive: true });
  writeFileSync(join(s.repo, 'node_modules', 'typescript', 'bin', 'tsc'), '// stand-in\n');
  writeFileSync(join(s.repo, '.gitignore'), 'node_modules/\n');
  s.git('add', '.gitignore');
  s.git('commit', '-q', '-m', 'ignore');
  git(s.repo, ['init', '-q', '--bare', origin]);
  s.git('remote', 'add', 'origin', origin);
  s.git('push', '-q', 'origin', 'main');
  s.config({ crew: { coolMinutes: 0 } });
  openChef(chef, s.env);
  const calls: string[][] = [];
  const run: Run = (cmd, args, cwd) => {
    calls.push([cmd, ...args]);
    return cmd === 'git' ? defaultRun(cmd, args, cwd) : { ok: true, out: '', err: '' };
  };
  return { s, calls, run, origin };
}

const friction = (s: Sandbox, ...sigs: [string, number][]) => {
  for (const [text, n] of sigs) for (let i = 0; i < n; i++) recordFriction('app-a', [{ kind: 'stalled', detail: '', text }], s.env);
};

test('selfClone refuses what is not a clone with a remote', () => {
  const plain = mkdtempSync(join(tmpdir(), 'maitre-cli-plain-'));
  assert.throws(() => selfClone(plain), /is not a git clone with a remote/);
  const { s } = setup();
  try {
    assert.equal(selfClone(s.repo), realpathSync.native(s.repo));
    mkdirSync(join(s.repo, 'sub'));
    assert.throws(() => selfClone(join(s.repo, 'sub')), /is not a git clone with a remote/);
    const lonely = mkdtempSync(join(tmpdir(), 'maitre-cli-lonely-'));
    git(lonely, ['init', '-q']);
    assert.throws(() => selfClone(lonely), /is not a git clone with a remote/);
  } finally {
    s.done();
  }
});

test('the brigade starts from an up-to-date origin/main and leaves the checkout alone', () => {
  const { s, run, origin } = setup();
  try {
    friction(s, ['one', 1]);
    // Somebody else pushed meanwhile.
    const other = join(s.home, '..', 'other');
    git(s.repo, ['clone', '-q', '-b', 'main', origin, other]);
    writeFileSync(join(other, 'new.txt'), 'x\n');
    for (const a of [['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@e.x', 'commit', '-q', '-m', 'later'], ['push', '-q', 'origin', 'main']]) assert.ok(git(other, a).ok);
    const latest = git(other, ['rev-parse', 'HEAD']).out;
    // The user's checkout is on another branch, ahead, and dirty.
    s.git('checkout', '-q', '-b', 'mine');
    writeFileSync(join(s.repo, 'mine.txt'), 'x\n');
    s.git('add', 'mine.txt');
    s.git('commit', '-q', '-m', 'mine');
    writeFileSync(join(s.repo, 'dirty.txt'), 'x\n');
    const before = [s.git('rev-parse', 'HEAD'), s.git('status', '--porcelain'), s.git('branch', '--show-current')];
    const r = startImprovement({ chef: 'app', clone: s.repo, run, start: noStart }, s.env);
    assert.equal(r.base, latest);
    assert.equal(r.baseBranch, undefined);
    assert.match(r.branch!, /^maitre-improve\/[a-z0-9]+$/);
    assert.deepEqual([s.git('rev-parse', 'HEAD'), s.git('status', '--porcelain'), s.git('branch', '--show-current')], before);
    // The worktree can build and shows nothing to commit.
    assert.ok(existsSync(join(r.worktree!, 'node_modules', 'typescript', 'bin', 'tsc')));
    assert.equal(git(r.worktree!, ['status', '--porcelain']).out, '');
    assert.equal(r.improve, 'stalled:one');
    assert.equal(frictionOf(s.env).tries[0]!.state, 'running');
    assert.ok(readFileSync(git(r.worktree!, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']).out, 'utf8').includes('/node_modules'));
  } finally {
    s.done();
  }
});

test('no argument names the chef, the room or the folder, and one improvement follows the other', () => {
  const { s, calls, run } = setup('acme-billing');
  try {
    friction(s, ['one', 2], ['two', 1]);
    const first = startImprovement({ chef: 'acme-billing', clone: s.repo, run, start: noStart }, s.env);
    assert.throws(() => startImprovement({ chef: 'acme-billing', clone: s.repo, run, start: noStart }, s.env), /already open/);
    archive(first.room, { discard: true }, s.env);
    const second = startImprovement({ chef: 'acme-billing', clone: s.repo, run, start: noStart }, s.env);
    assert.notEqual(first.branch, second.branch);
    assert.deepEqual([first.improve, second.improve], ['stalled:one', 'stalled:two']);
    assert.ok(calls.length > 0);
    assert.doesNotMatch(JSON.stringify(calls), /acme/);
    assert.doesNotMatch(first.branch! + second.branch!, /acme|billing/);
  } finally {
    s.done();
  }
});

test('it picks the most frequent group not tried, by number or by default', () => {
  const { s, run } = setup();
  try {
    friction(s, ['rare', 1], ['common', 3], ['middle', 2]);
    assert.throws(() => startImprovement({ chef: 'app', n: 9, clone: s.repo, run, start: noStart }, s.env), /no group 9/);
    const a = startImprovement({ chef: 'app', clone: s.repo, run, start: noStart }, s.env);
    assert.equal(a.improve, 'stalled:common');
    archive(a.room, { discard: true }, s.env);
    // Number 1 is the one already tried.
    assert.throws(() => startImprovement({ chef: 'app', n: 1, clone: s.repo, run, start: noStart }, s.env), /was tried already/);
    const b = startImprovement({ chef: 'app', n: 3, clone: s.repo, run, start: noStart }, s.env);
    assert.equal(b.improve, 'stalled:rare');
  } finally {
    s.done();
  }
});

test('a group comes back only if it happened again after its fix was merged', () => {
  const { s, run } = setup();
  try {
    friction(s, ['bug', 1]);
    const r = startImprovement({ chef: 'app', clone: s.repo, run, start: noStart }, s.env);
    archive(r.room, { discard: true }, s.env);
    const g = () => Object.values(frictionOf(s.env).groups)[0]!;
    assert.equal(eligible(g(), frictionOf(s.env).tries), false);
    const merged = Date.now();
    changeFriction(s.env, (f) => void (f.tries[0]!.mergedAt = merged));
    assert.equal(eligible(g(), frictionOf(s.env).tries), false);
    changeFriction(s.env, (f) => void (f.groups['stalled:bug']!.last = merged + 1));
    assert.equal(eligible(g(), frictionOf(s.env).tries), true);
  } finally {
    s.done();
  }
});

test('without installed dependencies or with a failed fetch, nothing is reserved', () => {
  const { s, run } = setup();
  try {
    friction(s, ['bug', 1]);
    assert.throws(() => startImprovement({ chef: 'app', clone: s.repo, run: () => ({ ok: false, out: '', err: 'no network' }), start: noStart }, s.env), /git fetch origin main failed: no network/);
    assert.deepEqual(frictionOf(s.env).tries, []);
    rmSync(join(s.repo, 'node_modules'), { recursive: true });
    assert.throws(() => startImprovement({ chef: 'app', clone: s.repo, run, start: noStart }, s.env), /run npm ci in/);
    assert.deepEqual(frictionOf(s.env).tries, []);
  } finally {
    s.done();
  }
});

test('the brief says to confirm the defect, to change nothing otherwise, and to use invented text', () => {
  const g = { sig: 'stalled:late', kind: 'stalled' as const, count: 3, first: 0, last: 86_400_000, rooms: ['a', 'b'], sample: 'it was late' };
  const brief = improveBrief(g);
  assert.match(brief, /stalled:late/);
  assert.match(brief, /Confirm the defect/);
  assert.match(brief, /change nothing/);
  assert.match(brief, /invented/);
  assert.match(brief, /Do not push/);
});
