import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openChef } from '../src/chef.js';
import { spawnCommis } from '../src/crew.js';
import { frictionGroups, lacksDependencies, normalize, publicSig, recordFriction, signature } from '../src/friction.js';
import { readRoom } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { ROOT, sandbox, type Sandbox } from './sandbox.js';

const names = ['acme-billing-job', 'acme-billing', 'acme-work'];

test('a signature holds no path, id, number, time or name', () => {
  const a = normalize('no account named acme-work; run /home/ana/x/y.json at 12:30 (3f2a9c81d)', names);
  assert.equal(a, 'no account named <name>; run <path> at <n> (<id>)');
  assert.equal(normalize('cannot open C:\\Users\\Bo\\p\\f.txt after 9 tries'), normalize('cannot open /tmp/zz/other.txt after 120 tries'));
  assert.equal(normalize('first line\nsecond'), 'first line');
  assert.equal(normalize('x'.repeat(200)).length, 60);
});

test('what a denied call leaves in its signature is the tool and, when it is safe, the program', () => {
  const sig = (detail: string, text: string) => signature({ kind: 'denied', detail, text }, names);
  assert.equal(sig('Bash', 'curl https://example.com/1'), 'denied:Bash:curl');
  assert.equal(sig('Bash', 'TOKEN=s3cr3t ./deploy-acme.sh --prod'), 'denied:Bash');
  assert.equal(sig('Bash', './run.sh'), 'denied:Bash');
  assert.equal(sig('mcp__acme__query', ''), 'denied:mcp');
  assert.equal(sig('Read', '/etc/passwd'), 'denied:Read');
  assert.equal(signature({ kind: 'failed', detail: 'error', text: 'no account named acme-work; x' }, names), 'failed:error:no account named <name>; x');
});

test('only a question about missing dependencies is one', () => {
  assert.ok(lacksDependencies('npm ci is needed in this worktree'));
  assert.ok(lacksDependencies('tsc is not installed here: node_modules is missing'));
  assert.ok(!lacksDependencies('Postgres or SQLite?'));
});

function setup(config: unknown = { crew: { coolMinutes: 0 } }): Sandbox {
  const s = sandbox();
  s.config({ accounts: [{ name: 'acme-work', dir: join(s.home, 'a') }], ...(config as object) });
  openChef('app', s.env);
  return s;
}

test('groups keep count, first, last, rooms and a sample; limits are not ours', () => {
  const s = setup();
  try {
    recordFriction('app-a', [{ kind: 'failed', detail: 'server', text: 'overloaded at 10:01\nmore' }], s.env);
    recordFriction('app-b', [{ kind: 'failed', detail: 'server', text: 'overloaded at 10:07' }], s.env);
    recordFriction('app-b', [{ kind: 'failed', detail: 'usage', text: 'limit' }, { kind: 'failed', detail: 'credits', text: 'x' }, { kind: 'failed', detail: 'auth', text: 'y' }], s.env);
    const [g, ...rest] = frictionGroups(s.env);
    assert.equal(rest.length, 0);
    assert.deepEqual([g!.sig, g!.kind, g!.count, g!.rooms], ['failed:server:overloaded at <n>', 'failed', 2, ['app-a', 'app-b']]);
    assert.ok(g!.first <= g!.last);
    assert.equal(g!.sample, 'server: overloaded at 10:07');
  } finally {
    s.done();
  }
});

test('eight processes writing at once count eight', async () => {
  const s = setup();
  try {
    const code = `import('${new URL('../src/friction.js', `file://${ROOT}/dist/test/`).href}').then((m) => m.recordFriction('app-x', [{ kind: 'stalled', detail: '', text: 'late' }]))`;
    await Promise.all(
      Array.from({ length: 8 }, () => new Promise<void>((ok, bad) => spawn(process.execPath, ['-e', code], { env: s.env, stdio: 'ignore' }).on('exit', (c) => (c === 0 ? ok() : bad(new Error(`exit ${c}`)))))),
    );
    assert.equal(frictionGroups(s.env)[0]!.count, 8);
  } finally {
    s.done();
  }
});

test('a broken friction file is not wiped by a write, and does not stop a read', () => {
  const s = setup();
  try {
    writeFileSync(join(s.home, 'state', 'friction.json'), '{not json');
    assert.deepEqual(frictionGroups(s.env), []);
    assert.throws(() => recordFriction('app-a', [{ kind: 'stalled', detail: '', text: 't' }], s.env));
  } finally {
    s.done();
  }
});

const solo = async (s: Sandbox, brief: string, o = {}) => {
  const r = spawnCommis({ chef: 'app', name: 'job', brief, cwd: s.repo, brigade: false }, s.env, () => {});
  await supervise(r.room, s.env, { prCheck: () => ({ open: [] }), ...o });
  return readRoom(r.room, s.env)!;
};
const brigade = async (s: Sandbox, brief: string) => {
  const r = spawnCommis({ chef: 'app', name: 'job', brief, cwd: s.repo, brigade: true }, s.env, () => {});
  await supervise(r.room, s.env, { prCheck: () => ({ open: [] }) });
};
const sigs = (s: Sandbox) => frictionGroups(s.env).map((g) => [g.sig, g.count]);

test('a turn that fails after its retries is recorded; one that only needs the account is not', async () => {
  const s = setup({ crew: { coolMinutes: 0, retries: 0 } });
  try {
    await solo(s, '[fake:throttled] go');
    assert.equal(frictionGroups(s.env).length, 1);
    assert.match(frictionGroups(s.env)[0]!.sig, /^failed:throttled:api error: request rejected \(<n>\)/);
  } finally {
    s.done();
  }
  const t = setup();
  try {
    await solo(t, '[fake:usage-limit] go');
    assert.deepEqual(frictionGroups(t.env), []);
  } finally {
    t.done();
  }
});

test('a stall is recorded once, before the retry', async () => {
  const s = setup({ crew: { coolMinutes: 0, retries: 0 } });
  try {
    await solo(s, '[fake:slow] go', { idleMs: 50 });
    assert.equal(frictionGroups(s.env).length, 1);
    assert.match(frictionGroups(s.env)[0]!.sig, /^stalled:/);
    assert.equal(frictionGroups(s.env)[0]!.count, 1);
  } finally {
    s.done();
  }
});

test('work not approved, and an approval that owes its guards, are recorded', async () => {
  const s = setup();
  try {
    await brigade(s, '[fake:reject-always] go');
    assert.deepEqual(sigs(s), [['not-approved', 1]]);
  } finally {
    s.done();
  }
  const t = setup();
  try {
    await brigade(t, '[fake:guard-forgotten] go');
    assert.deepEqual(sigs(t), [['guards-owed:no-section', 1]]);
  } finally {
    t.done();
  }
});

test('denied calls are counted once a turn, and leave no secret', async () => {
  const s = setup();
  try {
    await solo(s, '[fake:denied] go');
    assert.deepEqual(sigs(s).sort(), [['denied:Bash', 1], ['denied:Bash:curl', 1], ['denied:mcp', 1]]);
    assert.doesNotMatch(JSON.stringify(sigs(s)), /acme|s3cr3t/);
  } finally {
    s.done();
  }
});

test('a commis that asks for installed dependencies is recorded', async () => {
  const s = setup();
  try {
    const after = await solo(s, '[fake:ask-deps] go');
    assert.equal(after.phase, 'asking');
    assert.deepEqual(sigs(s), [['asked:no-dependencies', 1]]);
  } finally {
    s.done();
  }
  const t = setup();
  try {
    await solo(t, '[fake:ask] go');
    assert.deepEqual(frictionGroups(t.env), []);
  } finally {
    t.done();
  }
});

test('the account of the room is masked even when the config no longer has it', async () => {
  const s = setup();
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: 'go', cwd: s.repo, brigade: false, account: 'acme-work' }, s.env, () => {});
    // The account is removed after the commis was started: the turn then fails by naming it.
    s.config({ crew: { coolMinutes: 0, retries: 0 } });
    await supervise(r.room, s.env, { prCheck: () => ({ open: [] }) });
    const [g] = frictionGroups(s.env);
    assert.equal(g!.sig, 'failed:error:no account named <name>; see maitre-cli account list');
    assert.match(g!.sample, /acme-work/);
    assert.doesNotMatch(JSON.stringify(sigs(s)), /acme/);
  } finally {
    s.done();
  }
});

test('a friction file with a malformed group or try is read without the bad entries', () => {
  const s = setup();
  try {
    const good = { sig: 'not-approved', kind: 'not-approved', count: 2, first: 1, last: 2, rooms: ['a'], sample: 's' };
    writeFileSync(join(s.home, 'state', 'friction.json'), JSON.stringify({ groups: { bad: { sig: 'bad' }, other: 5, good }, tries: [{ sig: 'x' }, 7] }));
    assert.deepEqual(frictionGroups(s.env).map((g) => g.sig), ['not-approved']);
    const out = s.cli('improve');
    assert.equal(out.code, 0, out.err);
    assert.match(out.out, /1\. 2× not-approved/);
  } finally {
    s.done();
  }
});

test('improve lists the most frequent group first', () => {
  const s = setup();
  try {
    assert.match(s.cli('improve').out, /no friction recorded/);
    recordFriction('app-a', [{ kind: 'stalled', detail: '', text: 'once' }], s.env);
    for (let i = 0; i < 2; i++) recordFriction('app-a', [{ kind: 'not-approved', detail: '', text: 'notes' }], s.env);
    const out = s.cli('improve').out;
    assert.match(out, /^1\. 2× not-approved\n/);
    assert.match(out, /\n2\. 1× stalled:once/);
    assert.match(out, /e\.g\. notes/);
  } finally {
    s.done();
  }
});

test('the public part of a signature has no text of the failure', () => {
  for (const [sig, out] of [['failed:error:no host billing.acme: gone', 'failed:error'], ['stalled:it was late', 'stalled'], ['denied:Bash:curl', 'denied:Bash:curl'], ['not-approved', 'not-approved'], ['asked:no-dependencies', 'asked:no-dependencies']]) assert.equal(publicSig(sig!), out);
});
