// The second review by the Codex CLI, when it works. Every test runs against test/fake-codex.mjs: none may reach the
// real one. What goes wrong is in second-edges.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTalk } from '../src/brigade.js';
import { CODEX_ENV_KEYS, codexEnv, CODEX_FLAGS, parseAnswer } from '../src/codex.js';
import { DEFAULTS, parseConfig } from '../src/config.js';
import { answer, archive, spawnCommis } from '../src/crew.js';
import { readRoom, updateRoom } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { ROOT, until } from './sandbox.js';
import { BASE, go, noStart, roles, setup, text } from './second-kit.js';

test('config: off by default, bad values fall back, and enabled with no repository warns', () => {
  assert.deepEqual(DEFAULTS.crew.brigade.secondReview, { enabled: false, repos: [], timeoutMinutes: 10 });
  assert.deepEqual(parseConfig(undefined).warnings, []);
  const warned = parseConfig({ crew: { brigade: { secondReview: { enabled: true } } } });
  assert.deepEqual(warned.warnings, ['crew.brigade.secondReview is enabled but lists no repository, so it runs nowhere']);
  const bad = parseConfig({ crew: { brigade: { secondReview: { enabled: 'yes', repos: ['a/b', ''], model: '-x', effort: 'High!', timeoutMinutes: 500 } } } });
  assert.deepEqual(bad.config.crew.brigade.secondReview, { enabled: false, repos: [], timeoutMinutes: 10 });
  assert.equal(bad.warnings.filter((w) => w.startsWith('config.json: ignoring invalid crew.brigade.secondReview')).length, 5);
  const good = parseConfig({ crew: { brigade: { secondReview: { enabled: true, repos: ['a/b'], model: 'gpt-x', effort: 'high', timeoutMinutes: 0.5 } } } });
  assert.deepEqual(good.config.crew.brigade.secondReview, { enabled: true, repos: ['a/b'], model: 'gpt-x', effort: 'high', timeoutMinutes: 0.5 });
  assert.deepEqual(good.warnings, []);
});

test('parseAnswer checks everything the schema only asks for', () => {
  const o = { id: 'c1', file: 'a.ts', line: 3, problem: 'p', evidence: 'e', status: 'open' };
  const ok = (v: unknown) => parseAnswer(JSON.stringify(v));
  assert.equal(ok({ verdict: 'CHANGES', objections: [o] }).ok, true);
  assert.equal(ok({ verdict: 'APPROVED', objections: [] }).ok, true);
  for (const bad of [
    { verdict: 'CHANGES', objections: [] },
    { verdict: 'MAYBE', objections: [] },
    { verdict: 'CHANGES', objections: [{ ...o, line: 1.5 }] },
    { verdict: 'CHANGES', objections: [{ ...o, evidence: ' ' }] },
    { verdict: 'CHANGES', objections: [o, o] },
    { verdict: 'CHANGES' },
  ]) assert.equal(ok(bad).ok, false, JSON.stringify(bad));
  assert.equal(parseAnswer('not json').ok, false);
  assert.equal(parseAnswer('[]').ok, false);
  const many = ok({ verdict: 'CHANGES', objections: Array.from({ length: 12 }, (_, i) => ({ ...o, id: `c${i}` })) });
  assert.ok(many.ok && many.objections.length === 10 && many.dropped === 2);
});

test('off by default: no call and nothing in the record', async () => {
  const s = setup(false);
  try {
    const r = await go(s, '[fake:codex-fix] task');
    assert.equal(s.codexCalls().length, 0);
    assert.equal(r.brigade!.second, undefined);
    assert.match(text(r), /^Approved at the pass after 1 review\.\n\ntasted it/);
    assert.deepEqual(roles(s), BASE);
  } finally {
    s.done();
  }
});

test('on, but the repository is not listed: no call', async () => {
  const s = setup({ repos: ['example/other'] });
  try {
    const r = await go(s, '[fake:codex-fix] task');
    assert.equal(s.codexCalls().length, 0);
    assert.equal(r.brigade!.second, undefined);
  } finally {
    s.done();
  }
});

test('a repository is listed by the owner/name of its origin', async () => {
  const s = setup({ repos: ['example/shop'] });
  try {
    s.git('remote', 'add', 'origin', 'https://example.com/example/shop.git');
    await go(s, '[fake:codex-approve] task');
    assert.equal(s.codexCalls().length, 1);
  } finally {
    s.done();
  }
});

test('--solo rooms get no second review', async () => {
  const s = setup();
  try {
    assert.equal(s.cli('crew', 'spawn', 'job', '--chef', 'app', '--brief', '[fake:codex-approve] task', '--solo').code, 0);
    await until(() => readRoom('app-job', s.env)?.phase === 'reported', 'the solo commis');
    assert.equal(s.codexCalls().length, 0);
    archive('app-job', { discard: true }, s.env);
  } finally {
    s.done();
  }
});

test('a room of improve gets none, and its report is the usual one', async () => {
  const s = setup();
  try {
    const r = await go(s, '[fake:codex-fix] task', (room) => updateRoom(room, () => ({ improve: 'some signature' }), s.env));
    assert.equal(s.codexCalls().length, 0);
    assert.match(text(r), /^Approved at the pass after 1 review\.\n\ntasted it/);
  } finally {
    s.done();
  }
});

test('approved at once: one call, the section on the second line, and Claude only for its own work', async () => {
  const s = setup();
  s.env.ANTHROPIC_API_KEY = 'sk-test';
  s.env.CLAUDE_CONFIG_DIR = join(s.home, 'nowhere');
  s.env.OPENAI_API_KEY = 'sk-openai';
  try {
    const r = await go(s, '[fake:codex-approve] task one');
    assert.deepEqual(roles(s), BASE);
    const [call] = s.codexCalls();
    assert.equal(s.codexCalls().length, 1);
    assert.deepEqual(call!.args.slice(0, 1 + CODEX_FLAGS.length), ['exec', ...CODEX_FLAGS]);
    for (const a of ['--output-schema', '-o']) assert.ok(call!.args.includes(a));
    assert.equal(call!.args.at(-1), '-');
    assert.ok(!call!.args.includes('resume'));
    assert.doesNotMatch(call!.args.join(' '), /task one|codex-approve/);
    assert.deepEqual(Object.keys(codexEnv(s.env)).filter((k) => !CODEX_ENV_KEYS.includes(k)), []);
    // macOS and Windows add variables of their own to every process, so the child is checked for ours only.
    assert.deepEqual(call!.envKeys.filter((k) => /^(ANTHROPIC|CLAUDE|OPENAI|MAITRE)/i.test(k)), []);
    assert.match(call!.prompt, /task one/);
    assert.match(call!.prompt, /\+\+\+ b\/work\.txt/);
    assert.match(call!.prompt, /PLAN v1/);
    assert.ok(readFileSync(join(ROOT, 'roles', 'inspecteur.md'), 'utf8').length > 0);
    assert.match(text(r), /^Approved at the pass after 1 review\.\nSecond review \(codex\): no objection\.\nCodex used 1000 tokens in, 50 out\./);
    assert.equal(r.brigade!.second!.calls, 1);
    assert.equal(r.spend!.by.inspecteur, undefined);
    assert.equal(r.spend!.usd, 1);
    assert.equal(r.approval!.head, s.git('rev-parse', 'crew/app-job'));
    assert.equal(r.claudePid, undefined);
  } finally {
    s.done();
  }
});

test('objections the cuisinier fixes: two calls, one reply, the pass confirms, and the final commit is approved', async () => {
  const s = setup();
  try {
    const r = await go(s, '[fake:codex-fix] task');
    assert.deepEqual(roles(s), [...BASE, 'cuisinier', 'passe']);
    const [ask, judge] = s.codexCalls();
    assert.equal(s.codexCalls().length, 2);
    assert.ok(judge!.args.includes('resume') && judge!.args.includes('thr-1234'));
    assert.match(judge!.prompt, /c1: fixed/);
    assert.match(judge!.prompt, /\+\+\+ b\/fix\.txt/);
    assert.doesNotMatch(ask!.prompt, /fix\.txt/);
    const reply = s.calls()[4]!;
    assert.ok(reply.args.includes('--resume'));
    assert.match(reply.prompt!, /second reviewer[^]*c1 \(work\.txt:1\)[^]*Evidence:[^]*fails without the fix/);
    assert.match(s.calls()[5]!.prompt!, /second reviewer[^]*c1 \[fixed\]/);
    assert.match(text(r), /^Approved at the pass after 1 review\.\nSecond review \(codex\): 1 fixed, 0 withdrawn, 0 open\.\n- c1 \[fixed\] work\.txt:1 /);
    assert.equal(r.approval!.head, s.git('rev-parse', 'crew/app-job'));
    assert.match(s.git('show', '--name-only', '--format=', r.approval!.head), /fix\.txt/);
    assert.deepEqual(r.brigade!.second!.usage, { in: 2000, out: 100 });
    assert.equal(r.brigade!.second!.calls, 2);
    const talk = readTalk(r.room, s.env).lines;
    assert.deepEqual(
      talk.filter((l) => l.kind === 'pass').map((l) => l.text).filter((t) => /inspecteur/.test(t)),
      ['passe → inspecteur: approved, sent for a second review', 'inspecteur → cuisinier: 1 objection', 'cuisinier → inspecteur: the reply', 'inspecteur → passe: the work changed; confirm it'],
    );
    const said = talk.filter((l) => l.role === 'inspecteur' && l.kind === 'say');
    assert.ok(said.length >= 1 && said[0]!.model === 'codex' && /c1/.test(said[0]!.text));
    assert.match(s.cli('crew', 'talk', r.room, '--no-follow').out, /inspecteur/);
  } finally {
    s.done();
  }
});

test('an objection the cuisinier contests and Codex withdraws needs no confirmation', async () => {
  const s = setup();
  try {
    const r = await go(s, '[fake:codex-contest] task');
    assert.deepEqual(roles(s), [...BASE, 'cuisinier']);
    assert.equal(s.codexCalls().length, 2);
    assert.match(text(r), /0 fixed, 1 withdrawn, 0 open/);
    assert.match(text(r), /- c1 \[withdrawn\]/);
    assert.equal(r.approval!.head, s.git('rev-parse', 'crew/app-job'));
  } finally {
    s.done();
  }
});

test('an objection left open is in the report, which is still an approval', async () => {
  const s = setup();
  try {
    const r = await go(s, '[fake:codex-open] task');
    assert.match(text(r), /^Approved at the pass/);
    assert.match(text(r), /0 fixed, 0 withdrawn, 1 open/);
    assert.match(text(r), /- c1 \[open\]/);
    assert.ok(r.approval);
  } finally {
    s.done();
  }
});

test('work that the cuisinier changed without committing is confirmed by the pass too', async () => {
  const s = setup();
  try {
    await go(s, '[fake:codex-dirty] task');
    assert.deepEqual(roles(s), [...BASE, 'cuisinier', 'passe']);
  } finally {
    s.done();
  }
});

test('a confirmation the pass refuses is not approved, with the section before what is open; no third call', async () => {
  const s = setup({}, { rounds: 2 });
  try {
    const r = await go(s, '[fake:codex-confirm-reject] task');
    assert.match(text(r), /^NOT approved at the pass after 2 reviews\.\n\nSecond review \(codex\): 1 fixed[^]*\n\nStill open:\n\n/);
    assert.equal(s.codexCalls().length, 2);
    assert.equal(r.approval, undefined);
  } finally {
    s.done();
  }
});

test('when Codex fails to judge the reply, the work that changed is still confirmed', async () => {
  const s = setup();
  try {
    const r = await go(s, '[fake:codex-fix-fail] task');
    assert.deepEqual(roles(s), [...BASE, 'cuisinier', 'passe']);
    assert.match(text(r), /0 fixed, 0 withdrawn, 1 open \(the reply was not judged: codex exited with code 1: stream disconnected\)/);
    assert.equal(r.approval!.head, s.git('rev-parse', 'crew/app-job'));
  } finally {
    s.done();
  }
});

test('a follow-up makes no new call, and its report says what the review covered', async () => {
  const s = setup();
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: '[fake:codex-fix] task', cwd: s.repo, brigade: true }, s.env, noStart);
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => readRoom(r.room, s.env)!.phase === 'reported', 'the report');
    // The supervisor is this process: let it go instead of having answer() stop it.
    updateRoom(r.room, () => ({ supervisor: undefined }), s.env);
    await done;
    assert.equal(s.codexCalls().length, 2);
    answer(r.room, 'also rename it', s.env, noStart);
    const again = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => readRoom(r.room, s.env)!.phase === 'reported' && readRoom(r.room, s.env)!.report !== undefined, 'the second report');
    assert.equal(s.codexCalls().length, 2);
    assert.match(text(readRoom(r.room, s.env)!), /Second review \(codex\) of the work before the follow-up: 1 fixed/);
    archive(r.room, { discard: true }, s.env);
    await again;
  } finally {
    s.done();
  }
});
