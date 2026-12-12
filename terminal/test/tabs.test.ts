import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TabList, tabLabel } from '../src/tabs';

const three = () => {
  const tabs = new TabList();
  const [a, b, c] = ['a', 'b', 'c'].map((t) => tabs.add('shell', t).id) as [number, number, number];
  return { tabs, a, b, c };
};

test('closing a tab shows its neighbour, and closing the last shows none', () => {
  const { tabs, a, b, c } = three();
  tabs.activate(b);
  assert.equal(tabs.close(b), c);
  assert.equal(tabs.close(c), a);
  assert.equal(tabs.close(a), undefined);
});

test('closing a tab behind leaves the one in front', () => {
  const { tabs, a, c } = three();
  assert.equal(tabs.close(a), c);
  assert.equal(tabs.close(999), c);
});

test('next and previous go round', () => {
  const { tabs, a, b, c } = three();
  assert.equal(tabs.next(), a);
  assert.equal(tabs.prev(), b);
  tabs.activate(a);
  assert.equal(tabs.prev(), c);
  assert.equal(tabs.at(1)?.id, b);
  assert.equal(tabs.at(8), undefined);
});

test('a room is found by its kind', () => {
  const tabs = new TabList();
  const chef = tabs.add('chef', 'shop', 'shop');
  assert.equal(tabs.findRoom('chef', 'shop'), chef);
  assert.equal(tabs.findRoom('room', 'shop'), undefined);
});

test('a title is plain text of a bounded length', () => {
  const tabs = new TabList();
  const { id } = tabs.add('shell', 'shell');
  tabs.setTitle(id, '\x1b[31mred\x1b[0m\nline‮');
  assert.equal(tabs.get(id)?.title, 'red line');
  tabs.setTitle(id, 'x'.repeat(300));
  assert.equal(tabs.get(id)?.title.length, 200);
  tabs.setTitle(id, '\x07');
  assert.equal(tabs.get(id)?.title, 'shell');
});

test("a tab says its title, and a chef's also its room", () => {
  assert.equal(tabLabel({ id: 1, kind: 'shell', title: 'vim' }), 'vim');
  assert.equal(tabLabel({ id: 2, kind: 'chef', title: 'shop', room: 'shop' }), 'shop');
  assert.equal(tabLabel({ id: 3, kind: 'chef', title: '✳ Fix it', room: 'shop' }), 'shop · ✳ Fix it');
});
