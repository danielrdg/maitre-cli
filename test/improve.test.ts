import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openChef } from '../src/chef.js';
import { answer, archive, spawnCommis } from '../src/crew.js';
import { supervise } from '../src/supervisor.js';
import { updateRoom, readRoom } from '../src/rooms.js';
import { changeFriction, frictionOf, recordFriction, type Event } from '../src/friction.js';
import { git } from '../src/git.js';
import { autoPick, defaultRun, eligible, improveBrief, selfClone, ship, startImprovement, type Run } from '../src/improve.js';
import { sandbox, type Sandbox } from './sandbox.js';

const noStart = () => {};

// A clone of maitre-cli: its origin is a bare repository on this machine, it has an installed compiler
// (a stand-in), and its checkout is on main.
function setup(chef = 'app', merge = false): { s: Sandbox; calls: string[][]; run: Run; origin: string } {
  const s = sandbox();
  const origin = join(s.home, '..', 'origin.git');
  mkdirSync(join(s.repo, 'node_modules', 'typescript', 'bin'), { recursive: true });
  writeFileSync(join(s.repo, 'node_modules', 'typescript', 'bin', 'tsc'), '// stand-in\n');
  writeFileSync(join(s.repo, '.gitignore'), 'node_modules/\n');
  mkdirSync(join(s.repo, 'src'));
  writeFileSync(join(s.repo, 'src', 'checks.ts'), 'export {};\n');
  s.git('add', '.gitignore', 'src');
  s.git('commit', '-q', '-m', 'ignore');
  git(s.repo, ['init', '-q', '--bare', origin]);
  s.git('remote', 'add', 'origin', origin);
  s.git('push', '-q', 'origin', 'main');
  s.config({ crew: { coolMinutes: 0 }, improve: { merge } });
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
    // The link goes with the worktree; what it points at stays.
    assert.equal(existsSync(first.worktree!), false);
    assert.ok(existsSync(join(s.repo, 'node_modules', 'typescript', 'bin', 'tsc')));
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

// ---- ship -----------------------------------------------------------------------------------------------

const SAMPLE = 'curl https://private.example/very/long/path?token=abc';
const commit = (wt: string, message: string, files: Record<string, string | null>) => {
  for (const [f, text] of Object.entries(files)) {
    if (text === null) git(wt, ['rm', '-q', f]);
    else {
      mkdirSync(dirname(join(wt, f)), { recursive: true });
      writeFileSync(join(wt, f), text);
      git(wt, ['add', f]);
    }
  }
  const made = git(wt, ['-c', 'user.name=t', '-c', 'user.email=t@e.x', 'commit', '-q', '-m', message]);
  assert.ok(made.ok, made.err);
  return git(wt, ['rev-parse', 'HEAD']).out;
};

// What gh would answer. Everything else goes to the real git, against the local origin.
function fakeGh(calls: string[][]) {
  const gh = { state: 'OPEN', head: undefined as string | undefined, checks: [{ name: 'test', bucket: 'pass' }] as { name: string; bucket: string }[], threads: [] as { isResolved: boolean }[], more: false, mergedAt: '2026-12-15T12:00:00Z' };
  const run: Run = (cmd, args, cwd) => {
    calls.push([cmd, ...args]);
    if (cmd === 'build') return { ok: true, out: '', err: '' };
    if (cmd === 'git') return defaultRun(cmd, args, cwd);
    const pushed = calls.filter((c) => c[0] === 'git' && c[1] === 'push').at(-1)?.[3]?.split(':')[0];
    const out = (v: unknown, ok = true) => ({ ok, out: JSON.stringify(v), err: '' });
    if (args[1] === 'create') return { ok: true, out: 'https://github.com/o/r/pull/7', err: '' };
    if (args[1] === 'view') return out({ state: gh.state, mergedAt: gh.state === 'MERGED' ? gh.mergedAt : null, headRefOid: gh.head ?? pushed });
    // gh exits 1 while a check fails or waits, and prints them all the same.
    if (args[1] === 'checks') return out(gh.checks, false);
    if (args[0] === 'api') return out({ data: { repository: { pullRequest: { reviewThreads: { nodes: gh.threads, pageInfo: { hasNextPage: gh.more } } } } } });
    return { ok: true, out: '', err: '' };
  };
  return { gh, run };
}

// A finished fix: one commit in the worktree, approved by the pass.
function approved(merge: boolean, files: Record<string, string | null> = { 'src/view.ts': 'export const v = 1;\n' }, message = 'fix: stalled', group = 'acme-billing-job', event: Event = { kind: 'denied', detail: 'Bash', text: SAMPLE }) {
  const t = setup('app', merge);
  recordFriction(group, [event], t.s.env);
  const calls: string[][] = [];
  const f = fakeGh(calls);
  const r = startImprovement({ chef: 'app', clone: t.s.repo, run: f.run, start: noStart }, t.s.env);
  calls.length = 0;
  const head = commit(r.worktree!, message, files);
  updateRoom(r.room, () => ({ phase: 'reported', report: { at: Date.now(), text: 'Approved' }, approval: { head, owed: false } }), t.s.env);
  const shipIt = () => ship(r.room, { clone: t.s.repo, run: f.run, pollMs: 1, waitMs: 20 }, t.s.env);
  return { ...t, ...f, r, head, calls, shipIt };
}

const refused = async (what: string, change: (a: ReturnType<typeof approved>) => void, message: RegExp, files?: Record<string, string | null>, commitMessage?: string) => {
  const a = approved(false, files, commitMessage);
  try {
    change(a);
    await assert.rejects(a.shipIt(), message, what);
    assert.deepEqual(a.calls, [], `${what}: nothing was run`);
  } finally {
    a.s.done();
  }
};

test('ship refuses, before running anything, work that is not approved, dirty, owing or changed', async () => {
  await refused('not approved', (a) => updateRoom(a.r.room, () => ({ approval: undefined }), a.s.env), /has not approved/);
  await refused('owing', (a) => updateRoom(a.r.room, () => ({ approval: { head: a.head, owed: true } }), a.s.env), /still has no check/);
  await refused('still at work', (a) => updateRoom(a.r.room, () => ({ phase: 'working' }), a.s.env), /has not reported/);
  await refused('dirty', (a) => writeFileSync(join(a.r.worktree!, 'x.txt'), 'x'), /not clean/);
  await refused('commit after the approval', (a) => commit(a.r.worktree!, 'more', { 'y.txt': 'y' }), /did not approve/);
});

test('ship refuses text of the friction log in a message, a file, or a room name', async () => {
  await refused('sample in a message', () => {}, /friction log/, undefined, `fix: ${SAMPLE.slice(5, 40)}`);
  await refused('sample in a file', () => {}, /friction log/, { 'src/view.ts': `// ${SAMPLE.slice(3, 40)}\n` });
  await refused('room in a file', () => {}, /room acme-billing-job/, { 'src/view.ts': '// see acme-billing-job\n' });
});

test('ship has nothing to ship when the brigade changed nothing', async () => {
  const t = setup('app');
  try {
    recordFriction('app-a', [{ kind: 'stalled', detail: '', text: SAMPLE }], t.s.env);
    const calls: string[][] = [];
    const f = fakeGh(calls);
    const r = startImprovement({ chef: 'app', clone: t.s.repo, run: f.run, start: noStart }, t.s.env);
    calls.length = 0;
    const head = git(r.worktree!, ['rev-parse', 'HEAD']).out;
    updateRoom(r.room, () => ({ phase: 'reported', approval: { head, owed: false } }), t.s.env);
    assert.match((await ship(r.room, { clone: t.s.repo, run: f.run }, t.s.env)).join('\n'), /nothing to ship: no change/);
    assert.equal(frictionOf(t.s.env).tries[0]!.result, 'nothing to ship: no change');
    assert.deepEqual(calls, []);
  } finally {
    t.s.done();
  }
});

test('ship pushes what the pass approved and merges it when every gate holds', async () => {
  const a = approved(true);
  try {
    const before = readFileSync(join(a.s.home, 'config.json'));
    const lines = await a.shipIt();
    const t = frictionOf(a.s.env).tries[0]!;
    assert.deepEqual(a.calls.find((c) => c[1] === 'push'), ['git', 'push', 'origin', `${a.head}:refs/heads/${t.branch}`]);
    const merge = a.calls.find((c) => c[1] === 'pr' && c[2] === 'merge')!;
    assert.deepEqual(merge.slice(merge.indexOf('--squash'), merge.indexOf('--subject')), ['--squash', '--match-head-commit', a.head]);
    assert.match(lines.join('\n'), /merged PR #7/);
    assert.equal(t.result, 'merged');
    assert.equal(t.pr, 7);
    assert.ok(t.mergedAt);
    // The clone is on main and clean: it follows main and builds.
    assert.ok(a.calls.some((c) => c.join(' ') === 'git merge --ff-only origin/main'));
    assert.ok(a.calls.some((c) => c[0] === 'build'));
    assert.deepEqual(readFileSync(join(a.s.home, 'config.json')), before);
    assert.match(a.calls.find((c) => c[2] === 'create')!.join(' '), /seen 1 times/);
    // Nothing forced, skipped or bypassed, and nothing of the log in what goes to GitHub.
    for (const c of a.calls) {
      for (const bad of ['--force', '-f', '--admin', '--no-verify', '--auto', '--delete-branch']) assert.ok(!c.includes(bad), `${bad} in ${c.join(' ')}`);
      assert.ok(!c.some((x) => x.startsWith('+')), c.join(' '));
    }
    const sent = JSON.stringify(a.calls.filter((c) => c[0] === 'gh' && c[1] === 'pr' && (c[2] === 'create' || c[2] === 'merge')));
    assert.doesNotMatch(sent, /private\.example|token|acme-billing-job/);
    assert.match(sent, /fix: denied:Bash:curl \(#7\)/);
  } finally {
    a.s.done();
  }
});

test('with improve.merge off the pull request is opened and left, without waiting for CI', async () => {
  const a = approved(false);
  try {
    assert.match((await a.shipIt()).join('\n'), /PR #7 left open: improve\.merge/);
    assert.ok(a.calls.some((c) => c[2] === 'create'));
    assert.ok(!a.calls.some((c) => c[2] === 'checks' || c[2] === 'merge'));
    // Run again: the same pull request, no new push or create.
    a.calls.length = 0;
    await a.shipIt();
    assert.ok(!a.calls.some((c) => c[1] === 'push' || c[2] === 'create'));
  } finally {
    a.s.done();
  }
});

test('a new commit on GitHub, a protected file or an open thread each keep the merge from happening', async () => {
  const cases: [string, (a: ReturnType<typeof approved>) => void, RegExp, Record<string, string | null>?][] = [
    ['head moved', (a) => (a.gh.head = 'f'.repeat(40)), /head: GitHub has ffff/],
    ['protected file deleted', () => {}, /protected files: src\/checks\.ts/, { 'src/checks.ts': null }],
    ['protected file added', () => {}, /protected files: .github\/workflows\/tëst\.yml/, { '.github/workflows/tëst.yml': 'on: push\n' }],
    ['a check failed', (a) => (a.gh.checks = [{ name: 'test', bucket: 'fail' }]), /checks: 1 not succeeded/],
    ['no check at all', (a) => (a.gh.checks = []), /checks: the pull request has none/],
    ['an open thread', (a) => (a.gh.threads = [{ isResolved: true }, { isResolved: false }]), /1 unresolved/],
    ['more threads than were read', (a) => (a.gh.more = true), /could not read them all/],
  ];
  for (const [what, change, message, files] of cases) {
    const a = approved(true, files);
    try {
      change(a);
      const out = (await a.shipIt()).join('\n');
      assert.match(out, message, what);
      assert.ok(!a.calls.some((c) => c[2] === 'merge'), `${what}: merged`);
    } finally {
      a.s.done();
    }
  }
});

const merges = (a: { calls: string[][] }) => a.calls.filter((c) => c[2] === 'merge');
const waiting = [{ name: 'test', bucket: 'pending' }];

test('an open pull request is shipped only as approved now: a withdrawn approval stops the merge', async () => {
  const a = approved(true);
  try {
    a.gh.checks = waiting;
    assert.match((await a.shipIt()).join('\n'), /left open: checks/);
    // The room went back to work; CI turns green meanwhile.
    updateRoom(a.r.room, () => ({ phase: 'working', approval: undefined }), a.s.env);
    a.gh.checks = [{ name: 'test', bucket: 'pass' }];
    await assert.rejects(a.shipIt(), /has not reported yet/);
    assert.deepEqual(merges(a), []);
  } finally {
    a.s.done();
  }
});

test('an open pull request gets the newly approved commit, and the old one is never merged', async () => {
  const a = approved(true);
  try {
    a.gh.checks = waiting;
    await a.shipIt();
    const next = commit(a.r.worktree!, 'fix: stalled, again', { 'src/other.ts': 'export const o = 1;\n' });
    updateRoom(a.r.room, () => ({ phase: 'reported', approval: { head: next, owed: false } }), a.s.env);
    a.gh.checks = [{ name: 'test', bucket: 'pass' }];
    a.calls.length = 0;
    assert.match((await a.shipIt()).join('\n'), /merged PR #7/);
    assert.deepEqual(a.calls.find((c) => c[1] === 'push'), ['git', 'push', 'origin', `${next}:refs/heads/${frictionOf(a.s.env).tries[0]!.branch}`]);
    assert.deepEqual(merges(a).map((c) => c[c.indexOf('--match-head-commit') + 1]), [next]);
    assert.notEqual(next, a.head);
  } finally {
    a.s.done();
  }
});

test('when the changed files cannot be read, nothing is merged', async () => {
  const a = approved(true);
  try {
    a.gh.checks = waiting;
    await a.shipIt();
    a.gh.checks = [{ name: 'test', bucket: 'pass' }];
    // No fetch, and no origin/main to find a merge base with.
    git(a.s.repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
    a.calls.length = 0;
    const out = (await ship(a.r.room, { clone: a.s.repo, run: (cmd, args, cwd) => (cmd === 'git' && args[0] === 'fetch' ? { ok: false, out: '', err: 'offline' } : a.run(cmd, args, cwd)), pollMs: 1, waitMs: 20 }, a.s.env)).join('\n');
    assert.match(out, /the changed files could not be read/);
    assert.deepEqual(merges(a), []);
  } finally {
    a.s.done();
  }
});

test('only the public part of a signature leaves: the text of the failure is in no title or body, and no commit may carry it', async () => {
  const text = 'Could not reach billing.acme.internal for 20 minutes';
  const sig = 'stalled:could not reach billing.acme.internal for <n> minutes';
  const event: Event = { kind: 'stalled', detail: '', text };
  const a = approved(false, undefined, 'fix: stalled (seen 3 times)', 'acme-billing-job', event);
  try {
    assert.match((await a.shipIt()).join('\n'), /opened PR #7/);
    const sent = JSON.stringify(a.calls);
    assert.match(sent, /fix: stalled"/);
    assert.doesNotMatch(sent, /acme\.internal/);
  } finally {
    a.s.done();
  }
  for (const [files, message] of [[undefined, `fix: ${sig}`], [{ 'src/view.ts': `// ${text.toLowerCase()}\n` }, 'fix: stalled']] as const) {
    const b = approved(false, files, message, 'acme-billing-job', event);
    try {
      await assert.rejects(b.shipIt(), /friction log/);
    } finally {
      b.s.done();
    }
  }
});

test('a start that fails after the room exists takes the room back, so the next one can start', () => {
  const { s, run } = setup();
  try {
    friction(s, ['one', 1]);
    assert.throws(() => startImprovement({ chef: 'app', clone: s.repo, run, start: () => { throw new Error('cannot start'); } }, s.env), /cannot start/);
    assert.deepEqual(frictionOf(s.env).tries, []);
    assert.equal(readRoom('app-improve', s.env)!.archivedAt !== undefined, true);
    assert.equal(startImprovement({ chef: 'app', clone: s.repo, run, start: noStart }, s.env).improve, 'stalled:one');
  } finally {
    s.done();
  }
});

test('a pull request merged by hand is recorded by the next ship, and the group may come back', async () => {
  const a = approved(false);
  try {
    await a.shipIt();
    archive(a.r.room, { discard: true }, a.s.env);
    a.gh.state = 'MERGED';
    a.gh.mergedAt = new Date(Date.now() + 100).toISOString();
    assert.match((await a.shipIt()).join('\n'), /PR #7 is merged/);
    const [t] = frictionOf(a.s.env).tries;
    assert.equal(t!.mergedAt, Date.parse(a.gh.mergedAt));
    assert.equal(eligible(Object.values(frictionOf(a.s.env).groups)[0]!, frictionOf(a.s.env).tries), false);
    await new Promise((f) => setTimeout(f, 150));
    recordFriction('app-a', [{ kind: 'stalled', detail: '', text: SAMPLE }], a.s.env);
    assert.equal(eligible(Object.values(frictionOf(a.s.env).groups)[0]!, frictionOf(a.s.env).tries), true);
  } finally {
    a.s.done();
  }
});

test('after a merge the clone is left alone unless it is on main and clean, and the output says what to run', async () => {
  const other = approved(true);
  try {
    other.s.git('checkout', '-q', '-b', 'mine');
    const out = (await other.shipIt()).join('\n');
    assert.ok(!other.calls.some((c) => c[0] === 'build' || c[2] === '--ff-only'));
    assert.match(out, /git pull --ff-only && npm run build/);
  } finally {
    other.s.done();
  }
  const dirty = approved(true);
  try {
    writeFileSync(join(dirty.s.repo, 'dirty.txt'), 'x');
    const out = (await dirty.shipIt()).join('\n');
    assert.ok(!dirty.calls.some((c) => c[0] === 'build'));
    assert.match(out, /git pull --ff-only && npm run build/);
  } finally {
    dirty.s.done();
  }
});

test('a follow-up to a finished commis takes its approval back', () => {
  const t = setup();
  try {
    recordFriction('app-a', [{ kind: 'stalled', detail: '', text: SAMPLE }], t.s.env);
    const r = startImprovement({ chef: 'app', clone: t.s.repo, run: t.run, start: noStart }, t.s.env);
    updateRoom(r.room, () => ({ phase: 'reported', approval: { head: 'a'.repeat(40), owed: false } }), t.s.env);
    answer(r.room, 'one more thing', t.s.env, noStart);
    assert.equal(readRoom(r.room, t.s.env)!.approval, undefined);
  } finally {
    t.s.done();
  }
});

test('the pass approving at the end of a brigade leaves its commit and what it still owes', async () => {
  for (const [mode, owed] of [['ok', false], ['guard-forgotten', true]] as const) {
    const s = sandbox();
    try {
      s.config({ crew: { coolMinutes: 0 } });
      openChef('app', s.env);
      const r = spawnCommis({ chef: 'app', name: 'job', brief: `[fake:${mode}] go`, cwd: s.repo, brigade: true }, s.env, noStart);
      await supervise(r.room, s.env, { prCheck: () => ({ open: [] }) });
      const after = readRoom(r.room, s.env)!;
      assert.deepEqual(after.approval, { head: r.base, owed });
    } finally {
      s.done();
    }
  }
  // Not approved: nothing to ship.
  const s = sandbox();
  try {
    s.config({ crew: { coolMinutes: 0 } });
    openChef('app', s.env);
    const r = spawnCommis({ chef: 'app', name: 'job', brief: '[fake:reject-always] go', cwd: s.repo, brigade: true }, s.env, noStart);
    await supervise(r.room, s.env, { prCheck: () => ({ open: [] }) });
    assert.equal(readRoom(r.room, s.env)!.approval, undefined);
  } finally {
    s.done();
  }
});

// ---- automatic mode ---------------------------------------------------------------------------------------

const DAY = 86_400_000;
const auto = (s: Sandbox, improve: Record<string, unknown> = {}) => s.config({ crew: { coolMinutes: 0 }, improve: { auto: true, threshold: 3, weekly: 1, ...improve } });

test('automatic mode starts only when it is on, a group reached the threshold, nothing is open and the week has room', () => {
  const { s, run } = setup();
  try {
    friction(s, ['few', 2], ['many', 3]);
    assert.equal(autoPick(s.env), undefined, 'off');
    auto(s, { threshold: 4 });
    assert.equal(autoPick(s.env), undefined, 'below the threshold');
    auto(s);
    assert.equal(autoPick(s.env)?.sig, 'stalled:many');
    auto(s, { weekly: 5 });
    const r = startImprovement({ chef: 'app', clone: s.repo, run, start: noStart, auto: true }, s.env);
    assert.equal(r.improve, 'stalled:many');
    assert.equal(autoPick(s.env), undefined, 'one is open');
    archive(r.room, { discard: true }, s.env);
    assert.equal(autoPick(s.env), undefined, 'the only group over the threshold was tried');
    friction(s, ['more', 3]);
    assert.equal(autoPick(s.env)?.sig, 'stalled:more');
    auto(s, { weekly: 1 });
    assert.equal(autoPick(s.env), undefined, 'one improvement this week is the limit');
    assert.equal(autoPick(s.env, Date.now() + 8 * DAY)?.sig, 'stalled:more');
    // The start checks again, inside the lock.
    assert.throws(() => startImprovement({ chef: 'app', clone: s.repo, run, start: noStart, auto: true }, s.env), /no improvement is due/);
  } finally {
    s.done();
  }
});

test('the supervisor ships an approved improvement once, and nothing else', async () => {
  const shipped = async (mode: string, o: { improve: boolean; auto: boolean }) => {
    const s = sandbox();
    try {
      s.config({ crew: { coolMinutes: 0 }, improve: { auto: o.auto } });
      openChef('app', s.env);
      const r = spawnCommis({ chef: 'app', name: 'job', brief: `[fake:${mode}] go`, cwd: s.repo, brigade: true }, s.env, noStart);
      if (o.improve) updateRoom(r.room, () => ({ improve: 'stalled:x' }), s.env);
      const rooms: string[] = [];
      await supervise(r.room, s.env, { prCheck: () => ({ open: [] }), ship: (room) => void rooms.push(room) });
      return rooms;
    } finally {
      s.done();
    }
  };
  assert.deepEqual(await shipped('ok', { improve: true, auto: true }), ['app-job']);
  assert.deepEqual(await shipped('reject-always', { improve: true, auto: true }), []);
  assert.deepEqual(await shipped('ok', { improve: true, auto: false }), []);
  assert.deepEqual(await shipped('ok', { improve: false, auto: true }), []);
});

test('opening a session never fails because of the friction log or the automatic mode', () => {
  const s = sandbox();
  try {
    auto(s, { threshold: 1 });
    mkdirSync(join(s.home, 'state'), { recursive: true });
    writeFileSync(join(s.home, 'state', 'friction.json'), '{broken');
    assert.equal(s.cli('claude', '--room', 'mine').code, 0);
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
  assert.match(brief, /may cite only `stalled` and/);
});
