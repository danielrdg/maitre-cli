import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chefArgs } from '../src/chef.js';
import { addWord, learned, vocabulary } from '../src/vocab.js';
import { sandbox } from './sandbox.js';

test('a learned word reaches the next chef session', () => {
  const s = sandbox();
  try {
    const told = () => chefArgs('app', [], s.env, s.repo).join('\n');
    assert.match(told(), /dictate/);
    assert.doesNotMatch(told(), /Learned so far/);
    assert.equal(s.cli('vocab', 'add', 'My  Tricly', 'maitre-cli').code, 0);
    assert.match(told(), /Learned so far: "my tricly" means "maitre-cli"/);
    // Saving a word must not stop to ask for permission.
    assert.match(told(), /"allow":\["Bash\(.* vocab add:\*\)"\]/);
    assert.match(s.cli('vocab').out, /my tricly +maitre-cli/);
    assert.equal(s.cli('vocab', 'remove', 'my tricly').code, 0);
    assert.deepEqual(vocabulary(s.env), []);
    assert.equal(s.cli('vocab', 'remove', 'my tricly').code, 1);
  } finally {
    s.done();
  }
});

test('the list stays short, one line each, and a broken file is not overwritten', () => {
  const s = sandbox();
  try {
    addWord('git\nrub', 'GitHub', s.env);
    addWord('GIT RUB', 'GitHub', s.env);
    assert.deepEqual(vocabulary(s.env), [['git rub', 'GitHub']]);
    assert.throws(() => addWord('x'.repeat(61), 'y', s.env), /under 60/);
    for (let i = 0; i < 205; i++) addWord(`word ${i}`, 'w', s.env);
    assert.equal(vocabulary(s.env).length, 200);
    writeFileSync(join(s.home, 'vocabulary.json'), '{ oops');
    assert.throws(() => addWord('a', 'b', s.env));
    assert.equal(readFileSync(join(s.home, 'vocabulary.json'), 'utf8'), '{ oops');
  } finally {
    s.done();
  }
});

test('only the newest words that fit go to the chef', () => {
  const words = Array.from({ length: 200 }, (_, i): [string, string] => [`${i} `.padEnd(60, 'x'), 'y'.repeat(60)]);
  const kept = learned(words);
  assert.ok(kept.join('; ').length <= 3000);
  assert.match(kept.at(-1)!, /^"199 /);
});
