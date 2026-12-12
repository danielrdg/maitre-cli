import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerText, isId, isLink, isRoom, isSize, isWrite } from '../src/guard';

test('sizes and ids are sane whole numbers', () => {
  assert.ok(isSize({ cols: 80, rows: 24 }));
  for (const bad of [NaN, 0, 1e9, '80', 80.5, undefined]) {
    assert.ok(!isSize({ cols: bad, rows: 24 }), String(bad));
    assert.ok(!isSize({ cols: 80, rows: bad }), String(bad));
  }
  assert.ok(!isSize(null));
  assert.ok(isId(1));
  for (const bad of [0, -1, 1.5, '1', NaN]) assert.ok(!isId(bad), String(bad));
  assert.ok(isWrite('ls\r'));
  assert.ok(!isWrite('x'.repeat(1024 * 1024 + 1)));
  assert.ok(!isWrite(5));
});

test('a room name cannot leave the rooms folder', () => {
  assert.ok(isRoom('shop-a'));
  for (const bad of ['../x', 'a b', '', 'a/b', 'a\\b', 7]) assert.ok(!isRoom(bad), String(bad));
});

test('an answer is some text of at most 4000 characters', () => {
  assert.deepEqual(answerText('  yes  '), { ok: true, text: 'yes' });
  for (const bad of ['', '   ', 'x'.repeat(4001), 'a\0b', 5]) assert.equal(answerText(bad).ok, false);
});

test('only web links are opened', () => {
  assert.ok(isLink('https://example.com/a'));
  assert.ok(isLink('http://localhost:3000'));
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'ssh://host', 'not a link', 7]) assert.ok(!isLink(bad), String(bad));
});
