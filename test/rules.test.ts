import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { guardsOf } from '../src/brigade.js';
import { chefArgs, openChef } from '../src/chef.js';
import { spawnCommis } from '../src/crew.js';
import { readRoom, updateRoom } from '../src/rooms.js';
import { addRule, recall, repoKey, rules } from '../src/rules.js';
import { supervise } from '../src/supervisor.js';
import { sandbox, type Sandbox } from './sandbox.js';

const noStart = () => {};
function setup(): Sandbox {
  const s = sandbox();
  s.config({ crew: { coolMinutes: 0 } });
  openChef('app', s.env);
  return s;
}
const run = async (s: Sandbox, brief: string) => {
  const r = spawnCommis({ chef: 'app', name: 'job', brief, cwd: s.repo, brigade: true }, s.env, noStart);
  await supervise(r.room, s.env, { prCheck: () => ({ open: [] }) });
  return readRoom(r.room, s.env)!;
};
const saved = (s: Sandbox) => rules(repoKey(s.repo), s.env).map(({ at: _, ...r }) => r);
const reviews = (s: Sandbox) => s.calls().filter((c) => c.role === 'passe').length;

test('the GUARDS section is read line by line', () => {
  assert.deepEqual(guardsOf('fine\n\n**GUARDS**\n- a => b is wrong => `./test/a.test.ts`\n2. no types => none: prose only\nnot an entry\nVERDICT: APPROVED'), [
    { mistake: 'a => b is wrong', guard: 'test/a.test.ts' },
    { mistake: 'no types', why: 'prose only' },
  ]);
  assert.deepEqual(guardsOf('The guards are fine.\n- x => y\nVERDICT: APPROVED'), []);
});

test('work approved at once owes no check', async () => {
  const s = setup();
  try {
    const r = await run(s, 'task');
    assert.equal(reviews(s), 2);
    assert.deepEqual(saved(s), []);
    assert.doesNotMatch(r.report!.text, /next time|Nothing checks/);
  } finally {
    s.done();
  }
});

test('a mistake the pass sent back is saved with the check the work added, and the next commis is told', async () => {
  const s = setup();
  try {
    // A commit nobody pushed keeps the commis open, so its supervisor runs until the room is archived below.
    const r = spawnCommis({ chef: 'app', name: 'job', brief: '[fake:guard] task', cwd: s.repo, brigade: true }, s.env, noStart);
    const supervisor = supervise(r.room, s.env, { recheckMs: 20 });
    while (!['reported', 'napping'].includes(readRoom(r.room, s.env)?.phase ?? '')) await new Promise((f) => setTimeout(f, 20));
    assert.match(s.calls().filter((c) => c.role === 'cuisinier')[1]!.prompt!, /add a check that fails on the code as it was/);
    assert.equal(reviews(s), 3);
    assert.deepEqual(saved(s), [{ mistake: 'the edge case is wrong', guard: 'work.txt' }]);
    const next = spawnCommis({ chef: 'app', name: 'next', brief: 'other', cwd: s.repo }, s.env, noStart);
    assert.match(next.brief!, /Mistakes made before[^]*- the edge case is wrong \(checked by work\.txt\)[^]*Task:\nother/);
    updateRoom(r.room, () => ({ archivedAt: Date.now() }), s.env);
    await supervisor;
  } finally {
    s.done();
  }
});

test('an approval that does not say what checks the mistake is asked once, then the report says so', async () => {
  const s = setup();
  try {
    const r = await run(s, '[fake:guard-forgotten] task');
    assert.equal(reviews(s), 4);
    assert.match(s.calls().at(-1)!.prompt!, /has no GUARDS section/);
    assert.match(r.report!.text, /^Approved at the pass after 2 reviews\.\n\nThe pass sent work back but did not say/);
    assert.deepEqual(saved(s), []);
  } finally {
    s.done();
  }
});

test('a named file that the work does not contain is not a check', async () => {
  const s = setup();
  try {
    const r = await run(s, '[fake:guard-absent] task');
    assert.equal(reviews(s), 4);
    assert.match(s.calls().at(-1)!.prompt!, /not among the ones the work adds or changes: test\/nowhere\.test\.js/);
    assert.match(r.report!.text, /Nothing checks these mistakes yet:\n- the edge case is wrong/);
    assert.deepEqual(saved(s), [{ mistake: 'the edge case is wrong', why: 'test/nowhere.test.js was named but is not part of the work' }]);
  } finally {
    s.done();
  }
});

test('clones of one repository share their rules, whatever the form of the remote', () => {
  const s = setup();
  try {
    const own = repoKey(s.repo);
    assert.ok(own.endsWith('.git'));
    s.git('remote', 'add', 'origin', 'git@github.com:acme/shop.git');
    assert.equal(repoKey(s.repo), 'acme/shop');
    s.git('remote', 'set-url', 'origin', 'https://github.com/acme/shop');
    assert.equal(repoKey(s.repo), 'acme/shop');
    const tree = join(dirname(s.repo), 'tree');
    s.git('worktree', 'add', '-q', tree);
    s.git('remote', 'remove', 'origin');
    assert.equal(repoKey(tree), own);
  } finally {
    s.done();
  }
});

test('a rule is saved without its check, settled later, and removed', () => {
  const s = setup();
  try {
    assert.match(s.cli('rule').out, /no rules saved/);
    assert.match(s.cli('rule', 'add', 'two  spaces\nand a line').out, /two spaces and a line\nnothing checks this yet/);
    assert.equal(s.cli('rule', 'add', 'x', '--guard', 'absent.test.ts').code, 1);
    assert.equal(s.cli('rule', 'add', 'x', '--guard', '../outside').code, 1);
    writeFileSync(join(s.repo, 'a.test.ts'), '');
    assert.equal(s.cli('rule', 'add', 'two spaces and a line', '--guard', './a.test.ts').code, 0);
    assert.deepEqual(saved(s), [{ mistake: 'two spaces and a line', guard: 'a.test.ts' }]);
    assert.match(s.cli('rule').out, /1\. two spaces and a line\n {3}checked by a\.test\.ts\n/);
    assert.equal(s.cli('rule', 'remove', '2').code, 1);
    assert.equal(s.cli('rule', 'remove', '1').code, 0);
    assert.deepEqual(saved(s), []);
  } finally {
    s.done();
  }
});

test('a broken rules file is never overwritten, and a brief holds only the newest that fit', () => {
  const s = setup();
  try {
    writeFileSync(join(s.home, 'rules.json'), '{ not json');
    assert.deepEqual(rules('acme/shop', s.env), []);
    assert.throws(() => addRule('acme/shop', { mistake: 'x' }, s.env));
    const many = Array.from({ length: 50 }, (_, i) => ({ mistake: `${i} ${'m'.repeat(90)}`, at: i }));
    const lines = recall(many, 500);
    assert.ok(lines.length > 0 && lines.length < 5);
    assert.match(lines.at(-1)!, /^- 49 /);
  } finally {
    s.done();
  }
});

test('the chef is told to turn a mistake into a check', () => {
  const s = setup();
  try {
    const args = chefArgs('app', [], s.env, s.repo);
    assert.match(args[args.indexOf('--append-system-prompt') + 1]!, /rule add "<the mistake/);
    assert.match(args[args.indexOf('--settings') + 1]!, /rule add:\*/);
  } finally {
    s.done();
  }
});
