import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTalk, say, talkFile, verdict, withoutHeldBack } from '../src/brigade.js';
import { openChef } from '../src/chef.js';
import { answer, archive, crewTree, spawnCommis } from '../src/crew.js';
import { readRoom, updateRoom } from '../src/rooms.js';
import { supervise } from '../src/supervisor.js';
import { sandbox, until, type Sandbox } from './sandbox.js';

const noStart = () => {};
function setup(brigade: Record<string, unknown> = {}, coolMinutes = 0): Sandbox {
  const s = sandbox();
  s.config({ crew: { coolMinutes, brigade } });
  openChef('app', s.env);
  return s;
}
const run = async (s: Sandbox, brief: string) => {
  const r = spawnCommis({ chef: 'app', name: 'job', brief, cwd: s.repo, brigade: true }, s.env, noStart);
  await supervise(r.room, s.env);
  return readRoom(r.room, s.env)!;
};
const roles = (s: Sandbox) => s.calls().map((c) => c.role);
const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];

test('a task goes from the planner to the pass, to the cook, and back to the pass', async () => {
  const s = setup();
  try {
    const after = await run(s, 'add the thing');
    assert.deepEqual(roles(s), ['sous-chef', 'passe', 'cuisinier', 'passe']);
    const [plan, critique, cook, review] = s.calls();
    assert.equal(flag(plan!.args, '--model'), 'opus');
    assert.equal(flag(plan!.args, '--effort'), 'high');
    assert.equal(flag(critique!.args, '--model'), 'fable');
    assert.equal(flag(cook!.args, '--model'), 'sonnet');
    // The cook has a cheaper helper for searching; the planner and the pass cannot edit.
    assert.equal(JSON.parse(flag(cook!.args, '--agents')!).plongeur.model, 'haiku');
    assert.ok(!cook!.args.includes('--disallowedTools'));
    for (const c of [plan!, critique!, review!]) assert.equal(flag(c.args, '--disallowedTools'), 'Edit');
    assert.match(flag(review!.args, '--append-system-prompt')!, /HELD BACK/);
    assert.match(critique!.prompt!, /add the thing[^]*PLAN v1/);
    assert.match(cook!.prompt!, /add the thing[^]*PLAN v1/);
    // The pass reviews in the conversation where it challenged the plan.
    assert.ok(review!.args.includes('--resume'));
    assert.match(review!.prompt!, /cooked it/);
    assert.match(after.report!.text, /^Approved at the pass after 1 review\./);
    assert.ok(after.archivedAt);
    const talk = readTalk(after.room, s.env).lines;
    assert.deepEqual(talk.filter((l) => l.kind === 'pass').map((l) => l.text), ['sous-chef → passe: a plan to challenge', 'passe → cuisinier: plan approved', 'cuisinier → passe: ready for review', 'passe: approved']);
    assert.deepEqual(talk.filter((l) => l.kind === 'say').map((l) => [l.role, l.model, l.text.split('\n')[0]]), [['sous-chef', 'opus', 'PLAN v1: do it'], ['passe', 'fable', 'tasted it'], ['cuisinier', 'sonnet', 'cooked it'], ['passe', 'fable', 'tasted it']]);
  } finally {
    s.done();
  }
});

test('work the pass sends back returns to the same cook, then to the pass again', async () => {
  const s = setup();
  try {
    const after = await run(s, '[fake:reject-once] task');
    assert.deepEqual(roles(s), ['sous-chef', 'passe', 'cuisinier', 'passe', 'cuisinier', 'passe']);
    const fix = s.calls()[4]!;
    assert.ok(fix.args.includes('--resume'));
    assert.match(fix.prompt!, /sent the work back[^]*edge case is wrong/);
    assert.match(s.calls()[5]!.prompt!, /fixed what the pass asked/);
    assert.match(after.report!.text, /^Approved at the pass after 2 reviews/);
  } finally {
    s.done();
  }
});

test('it stops after the configured rounds and says the work was not approved', async () => {
  const s = setup({ rounds: 2, planReview: false });
  try {
    const after = await run(s, '[fake:reject-always] task');
    assert.deepEqual(roles(s), ['sous-chef', 'cuisinier', 'passe', 'cuisinier', 'passe']);
    // Without the critique, the pass meets the task at the review.
    assert.match(s.calls()[2]!.prompt!, /task[^]*PLAN v1[^]*cooked it/);
    assert.match(after.report!.text, /^NOT approved at the pass after 2 reviews[^]*edge case/);
  } finally {
    s.done();
  }
});

test('a plan the pass objects to is revised once; the held-back cases stay with the pass', async () => {
  const s = setup();
  try {
    await run(s, '[fake:reject-plan] task');
    assert.deepEqual(roles(s), ['sous-chef', 'passe', 'sous-chef', 'cuisinier', 'passe']);
    const revise = s.calls()[2]!;
    assert.ok(revise.args.includes('--resume'));
    assert.match(revise.prompt!, /objected[^]*edge case/);
    assert.doesNotMatch(revise.prompt!, /secret case/);
    assert.match(s.calls()[3]!.prompt!, /PLAN v2/);
    assert.doesNotMatch(s.calls().filter((c) => c.role !== 'passe').map((c) => c.prompt).join('\n'), /secret case/);
  } finally {
    s.done();
  }
});

test('a question stops the station that asked, and a follow-up goes back through the cook and the pass', async () => {
  const s = setup({}, 60);
  try {
    const r = spawnCommis({ chef: 'app', name: 'job', brief: '[fake:ask] task', cwd: s.repo, brigade: true }, s.env, noStart);
    await supervise(r.room, s.env);
    assert.equal(readRoom(r.room, s.env)!.phase, 'asking');
    assert.deepEqual(roles(s), ['sous-chef']);
    answer(r.room, 'SQLite', s.env, noStart);
    const done = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => readRoom(r.room, s.env)!.phase === 'reported', 'the report');
    assert.deepEqual(roles(s), ['sous-chef', 'sous-chef', 'passe', 'cuisinier', 'passe']);
    assert.equal(s.calls()[1]!.prompt, 'SQLite');
    // The supervisor is this process: let it go instead of having answer() stop it.
    updateRoom(r.room, () => ({ supervisor: undefined }), s.env);
    await done;
    answer(r.room, 'also rename it', s.env, noStart);
    const again = supervise(r.room, s.env, { recheckMs: 20 });
    await until(() => roles(s).length === 7 && readRoom(r.room, s.env)!.phase === 'reported', 'the second report');
    assert.deepEqual(roles(s).slice(5), ['cuisinier', 'passe']);
    assert.equal(s.calls()[5]!.prompt, 'also rename it');
    archive(r.room, { discard: true }, s.env);
    await again;
  } finally {
    s.done();
  }
});

test('a role file in the config directory replaces the shipped one; the CLI prints the talk', async () => {
  const s = setup();
  try {
    mkdirSync(join(s.home, 'roles'));
    writeFileSync(join(s.home, 'roles', 'passe.md'), 'Be twice as strict.');
    assert.equal(s.cli('crew', 'spawn', 'job', '--chef', 'app', '--brief', 'task', '--solo').code, 0);
    await until(() => readRoom('app-job', s.env)?.archivedAt !== undefined, 'the solo commis');
    assert.deepEqual(roles(s), [undefined]);
    assert.match(s.cli('crew', 'spawn', 'two', '--chef', 'app', '--brief', 'task').out, /crew talk app-two/);
    await until(() => readRoom('app-two', s.env)?.archivedAt !== undefined, 'the brigade');
    assert.ok(flag(s.calls().at(-1)!.args, '--append-system-prompt')!.startsWith('Be twice as strict.'));
    const out = s.cli('crew', 'talk', 'app-two').out;
    assert.match(out, /sous-chef \(opus\)\n +PLAN v1: do it/);
    assert.match(out, /-- passe: approved|── passe: approved/);
  } finally {
    s.done();
  }
});

test('the tree shows the model of the station a brigade is at', () => {
  const s = setup({ roles: { passe: { model: 'opus' } } });
  try {
    const at = (name: string) => crewTree(s.env).chefs[0]!.children.find((k) => k.rec.room === name)!.model;
    const r = spawnCommis({ chef: 'app', name: 'job', brief: 'task', cwd: s.repo, brigade: true }, s.env, noStart);
    assert.equal(at(r.room), 'opus');
    const stage = (to: 'critique' | 'cook' | 'review') => updateRoom(r.room, (x) => ({ brigade: { ...x.brigade!, stage: to } }), s.env);
    stage('cook');
    assert.equal(at(r.room), 'sonnet');
    stage('review');
    assert.equal(at(r.room), 'opus');
    // --model on the spawn is the cook's; a single session has only that.
    const named = spawnCommis({ chef: 'app', name: 'named', brief: 'task', cwd: s.repo, brigade: true, model: 'haiku' }, s.env, noStart);
    assert.equal(at(named.room), 'opus');
    updateRoom(named.room, (x) => ({ brigade: { ...x.brigade!, stage: 'cook' } }), s.env);
    assert.equal(at(named.room), 'haiku');
    assert.equal(at(spawnCommis({ chef: 'app', name: 'solo', brief: 'task', cwd: s.repo }, s.env, noStart).room), undefined);
    assert.match(s.cli('crew').out, /app-named .* haiku /);
  } finally {
    s.done();
  }
});

test('a line of the talk that is JSON but not an object is skipped', () => {
  const s = sandbox();
  try {
    say('r', { role: 'passe', kind: 'say', text: 'one' }, s.env);
    appendFileSync(talkFile('r', s.env), 'null\n[]\n3\n');
    say('r', { role: 'passe', kind: 'say', text: 'two' }, s.env);
    const talk = readTalk('r', s.env);
    assert.deepEqual(talk.lines.map((l) => l.text), ['one', 'two']);
    assert.equal(talk.next, statSync(talkFile('r', s.env)).size);
  } finally {
    s.done();
  }
});

test('only an explicit approval approves', () => {
  assert.equal(verdict('fine\nVERDICT: APPROVED').approved, true);
  assert.equal(verdict('**VERDICT: APPROVED**').approved, true);
  assert.equal(verdict('VERDICT: APPROVED\nwait, no\nVERDICT: CHANGES').approved, false);
  assert.deepEqual(verdict('looks fine to me'), { approved: false, notes: 'looks fine to me' });
  assert.equal(withoutHeldBack('1. fix\n\nHELD BACK\ncase a\ncase b'), '1. fix');
});
