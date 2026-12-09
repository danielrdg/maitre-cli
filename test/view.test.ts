import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Node, State, Tree } from '../src/crew.js';
import { painter, visibleLength } from '../src/theme.js';
import { minutes, renderCrew, renderDoctor, rows, statusLine } from '../src/view.js';

const node = (room: string, state: State, parent?: string): Node => ({ rec: { room, createdAt: 0, model: 'sonnet', account: 'work', ...(parent ? { parent } : {}) }, state, detail: state });
const tree: Tree = {
  chefs: [
    { ...node('fix-login', 'open'), children: [node('fix-login-patch', 'working', 'fix-login'), { ...node('fix-login-tests', 'reported', 'fix-login'), archiveAt: 300_000 }] },
    { ...node('cart', 'away'), children: [node('cart-pricing-with-a-very-long-name-indeed', 'blocked', 'cart')] },
  ],
  orphans: [node('stray', 'orphan', 'gone')],
};
const looks = [
  { color: 'truecolor', unicode: true },
  { color: '256', unicode: true },
  { color: 'none', unicode: false },
] as const;

test('every line of the tree has the same width in every look', () => {
  for (const look of looks) {
    for (const width of [60, 80, 120]) {
      for (const l of renderCrew(tree, { paint: painter(look), width, now: 0, selected: 'fix-login-patch' })) assert.equal(visibleLength(l), width, l);
    }
  }
});

test('the tree says who needs you, on which account', () => {
  const text = renderCrew(tree, { paint: painter({ color: 'none', unicode: true }), width: 100, now: 0 }).join('\n');
  assert.match(text, /2 chefs · 4 commis · 1 needs you/);
  assert.match(text, /archives in 5m/);
  assert.match(text, /work/);
});

test('ASCII mode prints only ASCII', () => {
  const p = painter({ color: 'none', unicode: false });
  const all = [...renderCrew(tree, { paint: p, width: 80 }), ...renderDoctor(tree, p).lines, statusLine(tree, 'cart', p)].join('\n');
  assert.match(all, /^[\x20-\x7e\n]*$/);
});

test('folding a chef hides its commis and keeps orphans', () => {
  assert.equal(rows(tree).length, 6);
  assert.deepEqual(rows(tree, new Set(['fix-login'])).map((r) => r.room), ['fix-login', 'cart', 'cart-pricing-with-a-very-long-name-indeed', 'stray']);
});

test('status line: room, account, crew and who needs you', () => {
  assert.equal(statusLine(tree, 'cart', painter({ color: 'none', unicode: true })), 'maître ▸ cart [work] ▲ 1 crew ▲ 1 needs you');
});

test('minutes', () => assert.equal(minutes(90 * 60_000), '1h30'));
