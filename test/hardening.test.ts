import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advance, heldBackOf, readTalk } from '../src/brigade.js';
import { canRunTests, runners, testCommands } from '../src/checks.js';
import { chefArgs, openChef } from '../src/chef.js';
import { ahead, crewTree, movedPrompt, news, spawnCommis } from '../src/crew.js';
import { readRoom, updateRoom, type Room } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { painter, visibleLength } from '../src/theme.js';
import { renderCrew } from '../src/view.js';
import { sandbox, until, type Sandbox } from './sandbox.js';

const noStart = () => {};
function setup(crew: Record<string, unknown> = {}, more: Record<string, unknown> = {}): Sandbox {
  const s = sandbox();
  s.config({ crew: { coolMinutes: 0, ...crew }, ...more });
  openChef('app', s.env);
  return s;
}
const spawn = (s: Sandbox, name: string, brief: string, brigade = false): Room => spawnCommis({ chef: 'app', name, brief, cwd: s.repo, brigade }, s.env, noStart);
const room = (s: Sandbox, name: string) => readRoom(name, s.env)!;
const allowed = (args: string[]) => args.slice(args.indexOf('--allowedTools') + 1);

// ---- tests the commis may run ---------------------------------------------------------------------------

test('the test command comes from what the repository declares', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maitre-checks-'));
  try {
    assert.deepEqual(testCommands(dir), []);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'tsc' } }));
    assert.deepEqual(testCommands(dir), []);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
    assert.deepEqual(testCommands(dir), ['npm test', 'npm run test']);
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
    writeFileSync(join(dir, 'Makefile'), 'build:\n\ttrue\ntest:\n\ttrue\n');
    writeFileSync(join(dir, 'go.mod'), 'module x\n');
    assert.deepEqual(testCommands(dir), ['pnpm test', 'pnpm run test', 'go test', 'make test']);
    writeFileSync(join(dir, 'package.json'), 'not json');
    assert.deepEqual(testCommands(dir), ['go test', 'make test']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(canRunTests(['Bash(git add:*)', 'Bash(git commit:*)', 'Read']), false);
  assert.equal(canRunTests(['Bash(git add:*)', 'Bash(cargo test:*)']), true);
});

test('a commis may run the tests of its repository, unless detectTests is off', async () => {
  const s = setup();
  try {
    writeFileSync(join(s.repo, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
    const r = spawn(s, 'a', 'x');
    assert.deepEqual(r.tools, ['Bash(npm test:*)', 'Bash(npm run test:*)']);
    await supervise(r.room, s.env);
    const rules = allowed(s.calls()[0]!.args);
    assert.ok(rules.includes('Bash(npm test:*)') && rules.includes('Bash(git commit:*)'));
    assert.match(s.cli('crew', 'spawn', 'b', '--chef', 'app', '--brief', 'x', '--solo').out, /it may run the tests: npm test, npm run test/);
    s.config({ crew: { coolMinutes: 0, detectTests: false } });
    assert.equal(spawn(s, 'c', 'x').tools, undefined);
    assert.match(s.cli('crew', 'spawn', 'd', '--chef', 'app', '--brief', 'x').out, /it cannot run tests, so the pass can only read the diff/);
    s.config({ crew: { coolMinutes: 0, detectTests: false, allowedTools: ['Bash(make check:*)'] } });
    assert.doesNotMatch(s.cli('crew', 'spawn', 'e', '--chef', 'app', '--brief', 'x', '--solo').out, /tests/);
    await until(() => ['app-b', 'app-d', 'app-e'].every((n) => room(s, n).archivedAt !== undefined), 'the commis started by the CLI');
  } finally {
    s.done();
  }
});

test('only the pass of a brigade may start the interpreter, and it is told so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'maitre-runners-'));
  try {
    assert.deepEqual(runners(dir), []);
    const venv = join(dir, '.venv', 'bin', 'python');
    mkdirSync(join(dir, '.venv', 'bin'), { recursive: true });
    writeFileSync(venv, '');
    assert.deepEqual(runners(dir), [venv]);
    writeFileSync(join(dir, 'package.json'), '{}');
    writeFileSync(join(dir, 'go.mod'), 'module x\n');
    writeFileSync(join(dir, 'requirements.txt'), '');
    assert.deepEqual(runners(dir), ['node', 'go run', venv, 'python', 'python3']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const s = setup();
  try {
    writeFileSync(join(s.repo, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
    assert.equal(spawn(s, 'solo', 'x').runners, undefined);
    const r = spawn(s, 'job', 'task', true);
    assert.deepEqual(r.runners, ['Bash(node:*)']);
    await supervise(r.room, s.env);
    for (const c of s.calls()) {
      assert.equal(allowed(c.args).includes('Bash(node:*)'), c.role === 'passe', c.role);
      assert.ok(allowed(c.args).includes('Bash(npm test:*)'));
      const system = c.args[c.args.indexOf('--append-system-prompt') + 1]!;
      assert.equal(/you may run: npm test, npm run test, node\./.test(system), c.role === 'passe', c.role);
    }
    assert.match(s.cli('crew', 'spawn', 'two', '--chef', 'app', '--brief', 'x').out, /its pass may also run, for its own cases: node/);
    await until(() => room(s, 'app-two').archivedAt !== undefined, 'the brigade started by the CLI');
    s.config({ crew: { coolMinutes: 0, detectRunners: false } });
    assert.equal(spawn(s, 'off', 'task', true).runners, undefined);
  } finally {
    s.done();
  }
});

test('the pass gets the venv of the checkout by its absolute path, and every station is told it cannot leave the worktree', async () => {
  const s = setup();
  try {
    mkdirSync(join(s.repo, '.venv', 'bin'), { recursive: true });
    writeFileSync(join(s.repo, '.venv', 'bin', 'python'), '');
    const r = spawn(s, 'job', 'task', true);
    const python = join(r.repo!, '.venv', 'bin', 'python');
    const rule = `Bash(${python}:*)`;
    assert.deepEqual(r.runners, [rule]);
    await supervise(r.room, s.env);
    const roles = new Set<string>();
    for (const c of s.calls()) {
      if (!c.role) continue;
      roles.add(c.role);
      assert.equal(allowed(c.args).includes(rule), c.role === 'passe', c.role);
      const system = c.args[c.args.indexOf('--append-system-prompt') + 1]!;
      assert.equal(system.includes(`you may run: ${python}`), c.role === 'passe', c.role);
      assert.match(system, /a command that leaves it/, c.role);
    }
    assert.deepEqual([...roles].sort(), ['cuisinier', 'passe', 'sous-chef']);
    assert.equal(spawn(s, 'solo', 'x').runners, undefined);
    s.config({ crew: { coolMinutes: 0, detectRunners: false } });
    assert.equal(spawn(s, 'off', 'task', true).runners, undefined);
  } finally {
    s.done();
  }
});

// ---- cost -----------------------------------------------------------------------------------------------

test('what each station cost is kept and shown', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'job', 'task', true);
    await supervise(r.room, s.env);
    const spend = room(s, r.room).spend!;
    assert.deepEqual({ usd: spend.usd, in: spend.in, out: spend.out, turns: spend.turns }, { usd: 1, in: 400, out: 80, turns: 4 });
    assert.deepEqual(Object.fromEntries(Object.entries(spend.by).map(([k, v]) => [k, v.turns])), { 'sous-chef': 1, passe: 2, cuisinier: 1 });
    const out = s.cli('crew', 'show', r.room).out;
    assert.match(out, /cost: +\$1\.00 at API prices, 4 turns, 400 tokens in, 80 out/);
    assert.match(out, /passe +\$0\.50 +2 turns/);
  } finally {
    s.done();
  }
});

test('a session resumed several times counts each turn once, though it reports its whole cost every time', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'job', '[fake:reject-once] task', true);
    await supervise(r.room, s.env);
    const spend = room(s, r.room).spend!;
    assert.deepEqual(Object.fromEntries(Object.entries(spend.by).map(([k, v]) => [k, [v.turns, v.usd]])), { 'sous-chef': [1, 0.25], passe: [3, 0.75], cuisinier: [2, 0.5] });
    assert.equal(spend.usd, 1.5);
    assert.deepEqual(Object.values(room(s, r.room).sessionUsd!).sort(), [0.25, 0.5, 0.75]);
  } finally {
    s.done();
  }
});

test('the tree has a cost column when it is wide enough and something was spent', () => {
  const p = painter({ color: 'none', unicode: true });
  const spend = { usd: 1.5, in: 1, out: 1, turns: 1, by: {} };
  const tree = { chefs: [{ rec: { room: 'app', createdAt: 0 }, state: 'open' as const, detail: 'open', children: [{ rec: { room: 'app-a', createdAt: 0, parent: 'app', spend }, state: 'working' as const, detail: 'working' }, { rec: { room: 'app-b', createdAt: 0, parent: 'app' }, state: 'working' as const, detail: 'working' }] }], orphans: [] };
  const wide = renderCrew(tree, { paint: p, width: 100, now: 0 });
  assert.match(wide[1]!, /model +cost +age/);
  assert.match(wide.join('\n'), /app-a .*\$1\.50/);
  for (const l of wide) assert.equal(visibleLength(l), 100);
  assert.doesNotMatch(renderCrew(tree, { paint: p, width: 80, now: 0 }).join('\n'), /cost|\$/);
  tree.chefs[0]!.children.shift();
  assert.doesNotMatch(renderCrew(tree, { paint: p, width: 100, now: 0 }).join('\n'), /cost/);
});

// ---- errors that pass -----------------------------------------------------------------------------------

test('a throttled turn is started again in the same session, and says so', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'a', '[fake:throttled-once] do it');
    await supervise(r.room, s.env, { retryMs: 10 });
    const after = room(s, r.room);
    assert.equal(after.report?.text, 'hi there');
    assert.equal(after.retries, undefined);
    const [first, second] = s.calls();
    assert.equal(s.calls().length, 2);
    assert.ok(!first!.args.includes('--resume') && second!.args.includes('--resume'));
    assert.match(second!.prompt!, /passing error[^]*do it/);
    assert.match(readTalk(r.room, s.env).lines.map((l) => l.text).join('\n'), /commis: throttled, trying again in 0s \(1 of 3\)/);
  } finally {
    s.done();
  }
});

test('a Claude that gave up waiting for its prompt is started again', async () => {
  const s = setup();
  try {
    const r = spawn(s, 'a', '[fake:deaf-once] do it');
    await supervise(r.room, s.env, { retryMs: 10 });
    assert.equal(room(s, r.room).report?.text, 'hi there');
    assert.equal(s.calls().length, 2);
    assert.match(readTalk(r.room, s.env).lines.map((l) => l.text).join('\n'), /commis: stalled, trying again/);
  } finally {
    s.done();
  }
});

test('it gives up after crew.retries and stays failed', async () => {
  const s = setup({ retries: 2 });
  try {
    const r = spawn(s, 'a', '[fake:overloaded]');
    await supervise(r.room, s.env, { retryMs: 5 });
    assert.equal(s.calls().length, 3);
    assert.equal(room(s, r.room).phase, 'failed');
    assert.equal(room(s, r.room).failure?.kind, 'server');
    // A bad login is not worth trying again.
    const bad = spawn(s, 'b', '[fake:auth]');
    await supervise(bad.room, s.env, { retryMs: 5 });
    assert.equal(s.calls().length, 4);
  } finally {
    s.done();
  }
});

test('a Claude that prints nothing is stopped and the turn counts as stalled', async () => {
  const s = setup({ retries: 0 });
  try {
    const r = spawn(s, 'a', '[fake:slow]');
    await supervise(r.room, s.env, { idleMs: 300 });
    const after = room(s, r.room);
    assert.equal(after.phase, 'failed');
    assert.equal(after.failure?.kind, 'stalled');
    assert.match(after.failure!.text, /printed nothing/);
  } finally {
    s.done();
  }
});

// ---- places ---------------------------------------------------------------------------------------------

test('with crew.maxActive, a commis waits for the ones that started before it', async () => {
  const s = setup({ maxActive: 1, coolMinutes: 60 });
  try {
    const a = spawn(s, 'a', 'x');
    const b = spawn(s, 'b', 'x');
    updateRoom(b.room, () => ({ createdAt: a.createdAt + 1 }), s.env);
    // A room nobody supervises holds no place.
    assert.equal(ahead(room(s, b.room), s.env), 0);
    updateRoom(a.room, () => ({ phase: 'working', supervisor: { pid: process.pid, beatAt: Date.now() } }), s.env);
    assert.equal(ahead(room(s, b.room), s.env), 1);
    assert.equal(ahead(room(s, a.room), s.env), 0);
    const run = supervise(b.room, s.env, { queueMs: 10, recheckMs: 10 });
    await until(() => room(s, b.room).activity === 'queued', 'b to queue');
    assert.equal(s.calls().length, 0);
    assert.match(crewTree(s.env).chefs[0]!.children[1]!.detail, /^queued/);
    updateRoom(a.room, () => ({ phase: 'failed' }), s.env);
    await until(() => room(s, b.room).phase === 'reported', 'b to run');
    assert.equal(s.calls().length, 1);
    updateRoom(b.room, () => ({ archivedAt: Date.now() }), s.env);
    await run;
  } finally {
    s.done();
  }
});

// ---- news for the chef ----------------------------------------------------------------------------------

test('the chef is told once of each report, question and failure', async () => {
  const s = setup({ retries: 0, coolMinutes: 60 });
  try {
    assert.deepEqual(news('app', s.env), []);
    const a = spawn(s, 'a', '[fake:report] x');
    const run = supervise(a.room, s.env, { recheckMs: 10 });
    await until(() => room(s, a.room).phase === 'reported', 'the report');
    const q = spawn(s, 'q', '[fake:ask] x');
    await supervise(q.room, s.env);
    const f = spawn(s, 'f', '[fake:auth] x');
    await supervise(f.room, s.env);
    const told = news('app', s.env);
    assert.equal(told.length, 3);
    assert.match(told[0]!, /^app-a reported: patched the parser, tests pass\n  in full: .* crew show app-a$/);
    assert.match(told[1]!, /^app-q asks: Postgres or SQLite\?\n  reply with: .* crew answer app-q/);
    assert.match(told[2]!, /^app-f failed \(auth\)/);
    assert.deepEqual(news('app', s.env), []);
    // Archived since, with a new report: still told. One from before this chef opened is not.
    updateRoom(a.room, () => ({ archivedAt: Date.now(), report: { at: Date.now() + 1, text: 'second' } }), s.env);
    await run;
    assert.match(news('app', s.env)[0]!, /app-a reported: second/);
    updateRoom(a.room, () => ({ told: undefined, report: { at: 1, text: 'old' } }), s.env);
    assert.deepEqual(news('app', s.env), []);
    const out = s.cli('crew', 'news');
    assert.deepEqual([out.code, out.out], [0, '']);
  } finally {
    s.done();
  }
});

test('the chef session gets the news through a hook, unless news is off', () => {
  const s = setup();
  try {
    const settings = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1]!);
    const hook = settings(chefArgs('app', [], s.env, s.repo)).hooks.UserPromptSubmit[0].hooks[0];
    assert.equal(hook.type, 'command');
    assert.match(hook.command, /crew news$/);
    s.config({ news: false });
    assert.equal(settings(chefArgs('app', [], s.env, s.repo)).hooks, undefined);
  } finally {
    s.done();
  }
});

// ---- held-back cases and long plans ---------------------------------------------------------------------

test('the held-back cases are kept in the room and only a pass that starts over is given them', async () => {
  assert.equal(heldBackOf('1. fix\n\n**HELD BACK**\ncase a\ncase b\nVERDICT: CHANGES'), 'case a\ncase b');
  assert.equal(heldBackOf('all good\nVERDICT: APPROVED'), undefined);
  const s = setup();
  try {
    const r = spawn(s, 'job', '[fake:reject-plan] task', true);
    await supervise(r.room, s.env);
    const b = room(s, r.room).brigade!;
    assert.equal(b.heldBack, 'secret case');
    const at = (stage: 'cook' | 'review') => movedPrompt({ ...room(s, r.room), brigade: { ...b, stage } });
    assert.match(at('review'), /Your held-back cases[^]*secret case/);
    assert.doesNotMatch(at('cook'), /secret case/);
    // The cook has finished and the pass has no conversation left, as after a move to another account.
    const step = advance({ ...room(s, r.room), brigade: { ...b, stage: 'cook', sessions: {} } }, 'cooked', { rounds: 3, planReview: true });
    assert.match(step.patch!.prompt!, /task[^]*Your held-back cases[^]*secret case[^]*cooked/);
  } finally {
    s.done();
  }
});

test('a plan that is cut says so', () => {
  const r: Room = { room: 'x', createdAt: 0, brief: 'task', brigade: { stage: 'plan', round: 0, sessions: {} } };
  const cut = advance(r, 'p'.repeat(20_001), { rounds: 3, planReview: false });
  assert.match(cut.patch!.brigade!.plan!, /p\n\n\[The plan was cut here/);
  assert.doesNotMatch(advance(r, 'short plan', { rounds: 3, planReview: false }).patch!.brigade!.plan!, /cut/);
});
