import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountEnv, addAccount, marks, pickAccount, useAccount } from '../src/accounts.js';
import { openChef } from '../src/chef.js';
import { loadConfig } from '../src/config.js';
import { answer, archive, crewTree, relink, spawnCommis } from '../src/crew.js';
import { readRoom } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { renderCrew } from '../src/view.js';
import { painter } from '../src/theme.js';
import { sandbox, type Sandbox } from './sandbox.js';

const noStart = () => {};
const accountPath = (s: Sandbox, name: string) => join(s.home, 'accounts', name);
// The scenario the fake Claude plays when it runs with this account's config directory.
function behave(s: Sandbox, name: string, mode: string): void {
  mkdirSync(accountPath(s, name), { recursive: true });
  writeFileSync(join(accountPath(s, name), 'fake-mode'), mode);
}
function setup(work = 'ok', backup = 'ok'): Sandbox {
  const s = sandbox();
  addAccount('work', {}, s.env);
  addAccount('backup', {}, s.env);
  behave(s, 'work', work);
  behave(s, 'backup', backup);
  // No cooling: a successful turn archives at once, so supervise() returns.
  const config = JSON.parse(readFileSync(join(s.home, 'config.json'), 'utf8'));
  s.config({ ...config, crew: { coolMinutes: 0, retries: 0 } });
  openChef('app', s.env);
  return s;
}
const spawn = (s: Sandbox, name: string, account?: string) => spawnCommis({ chef: 'app', name, brief: 'task', cwd: s.repo, ...(account ? { account } : {}) }, s.env, noStart);
const next = (s: Sandbox, now?: number) => pickAccount(loadConfig(s.env), marks(s.env, now))?.name;

test('a commis that hits a usage limit moves to the next account by itself', async () => {
  const s = setup('usage-limit');
  try {
    const r = spawn(s, 'one');
    assert.equal(r.account, 'work');
    await supervise(r.room, s.env);
    const [first, second] = s.calls().slice(-2);
    assert.equal(first!.configDir, accountPath(s, 'work'));
    assert.equal(second!.configDir, accountPath(s, 'backup'));
    assert.ok(!second!.args.includes('--resume'), 'a session cannot be resumed on another account');
    assert.match(second!.prompt!, /earlier session already worked/);
    const after = readRoom(r.room, s.env);
    assert.equal(after!.account, 'backup');
    assert.equal(after!.failure, undefined);
    assert.equal(marks(s.env).work?.kind, 'usage');
    assert.equal(next(s), 'backup');
    // The fixture says the limit resets in an hour.
    assert.equal(next(s, Date.now() + 3_700_000), 'work');
  } finally {
    s.done();
  }
});

test('no credits marks the account for retryMinutes and moves too; throttling and a bad login do not', async () => {
  const s = setup('billing');
  try {
    const r = spawn(s, 'a');
    await supervise(r.room, s.env);
    const mark = marks(s.env).work!;
    assert.equal(mark.kind, 'credits');
    assert.ok(Math.abs(mark.until - Date.now() - 3_600_000) < 60_000);
    assert.equal(s.calls().at(-1)!.configDir, accountPath(s, 'backup'));
    for (const mode of ['throttled', 'auth', 'overloaded']) {
      behave(s, 'backup', mode);
      const room = spawn(s, mode);
      assert.equal(room.account, 'backup');
      const before = s.calls().length;
      await supervise(room.room, s.env);
      assert.equal(s.calls().length, before + 1, mode);
      assert.equal(readRoom(room.room, s.env)!.account, 'backup');
      assert.equal(marks(s.env).backup, undefined, mode);
    }
  } finally {
    s.done();
  }
});

test('with every account out, the commis tries each once, fails, and spawn creates nothing', async () => {
  const s = setup('usage-limit', 'billing');
  try {
    const r = spawn(s, 'a');
    const before = s.calls().length;
    await supervise(r.room, s.env);
    assert.equal(s.calls().length, before + 2);
    assert.equal(readRoom(r.room, s.env)!.failure?.kind, 'credits');
    assert.throws(() => spawn(s, 'c'), /no account to use: work is out of usage.*backup is out of credits/);
    assert.equal(readRoom('app-c', s.env), undefined);
    assert.ok(!existsSync(join(s.home, 'state', 'worktrees', 'app-c')));
  } finally {
    s.done();
  }
});

test('with failover off, a room stays on its account until the user moves it', async () => {
  const s = setup('usage-limit');
  try {
    const config = JSON.parse(readFileSync(join(s.home, 'config.json'), 'utf8'));
    s.config({ ...config, failover: { enabled: false } });
    const r = spawn(s, 'one');
    await supervise(r.room, s.env);
    assert.throws(() => relink(r.room, {}, s.env, noStart), /on account work, which is out of usage.*--account backup/);
    assert.throws(() => answer(r.room, 'go on', s.env, noStart), /--account backup/);
    assert.equal(readRoom(r.room, s.env)!.account, 'work');
    assert.equal(relink(r.room, { account: 'backup' }, s.env, noStart), 'app-one restarted on account backup');
    await supervise(r.room, s.env);
    assert.equal(s.calls().at(-1)!.configDir, accountPath(s, 'backup'));
  } finally {
    s.done();
  }
});

test('failover can be turned off', async () => {
  const s = setup('usage-limit');
  try {
    const config = JSON.parse(readFileSync(join(s.home, 'config.json'), 'utf8'));
    s.config({ ...config, failover: { enabled: false } });
    await supervise(spawn(s, 'a').room, s.env);
    assert.throws(() => spawn(s, 'b'), /failover is off/);
  } finally {
    s.done();
  }
});

test('credentials in the environment never override an account', () => {
  const s = setup();
  try {
    const dirty = { ...s.env, ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDE_CONFIG_DIR: '/elsewhere' };
    const { env, dropped } = accountEnv('backup', dirty);
    assert.equal(env.CLAUDE_CONFIG_DIR, accountPath(s, 'backup'));
    assert.deepEqual(dropped, ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']);
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
    addAccount('mine', { current: true }, s.env);
    assert.equal(accountEnv('mine', dirty).env.CLAUDE_CONFIG_DIR, undefined);
    assert.throws(() => accountEnv('gone', s.env), /no account named gone/);
  } finally {
    s.done();
  }
});

test('--current keeps the config directory the shell already points at', () => {
  const s = sandbox();
  try {
    addAccount('mine', { current: true }, { ...s.env, CLAUDE_CONFIG_DIR: join(s.home, 'elsewhere') });
    assert.deepEqual(loadConfig(s.env).accounts, [{ name: 'mine', dir: join(s.home, 'elsewhere') }]);
  } finally {
    s.done();
  }
});

test('use changes the preference; the tree shows each room its account', () => {
  const s = setup();
  try {
    useAccount('backup', s.env);
    const r = spawn(s, 'a');
    assert.equal(r.account, 'backup');
    assert.match(renderCrew(crewTree(s.env), { paint: painter({ color: 'none', unicode: true }), width: 100 }).join('\n'), /app-a.*backup/);
    archive(r.room, { discard: true }, s.env);
  } finally {
    s.done();
  }
});

test('the CLI: add, use, list, status, reset, remove, and opening claude on an account', () => {
  const s = sandbox();
  try {
    assert.match(s.cli('account', 'list').out, /no accounts configured/);
    assert.equal(s.cli('account', 'add', 'work', '--current').code, 0);
    assert.match(s.cli('account', 'add', 'backup').out, /account login backup/);
    assert.equal(s.cli('account', 'add', 'backup').code, 1);
    assert.equal(s.cli('account', 'use', 'backup').code, 0);
    assert.match(s.cli('account', 'list').out, /1\. backup[^]*2\. work[^]*new work goes to backup/);
    behave(s, 'backup', 'logged-out');
    assert.match(s.cli('account', 'status').out, /backup.*not signed in/);
    assert.equal(s.cli('account', 'reset', 'backup').code, 0);

    const opened = s.cli('claude', '--account', 'backup', '--room', 'mine', '--', '--resume');
    assert.equal(opened.code, 0, opened.err);
    const call = s.calls().at(-1)!;
    assert.equal(call.configDir, accountPath(s, 'backup'));
    assert.equal(call.room, 'mine');
    assert.equal(call.args.at(-1), '--resume');
    assert.ok(call.args.includes('--settings'));
    assert.ok(readRoom('mine', s.env)!.archivedAt, 'a chef with no crew is closed when the session ends');

    assert.match(s.cli('account', 'remove', 'backup').out, /directory is still at/);
    assert.ok(existsSync(accountPath(s, 'backup')));
  } finally {
    s.done();
  }
});

test('an invalid config.json is never overwritten', () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.home, 'config.json'), '{ oops');
    assert.throws(() => addAccount('work', {}, s.env), /not valid JSON/);
    assert.equal(readFileSync(join(s.home, 'config.json'), 'utf8'), '{ oops');
  } finally {
    s.done();
  }
});
