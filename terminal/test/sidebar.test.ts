import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, updateRoom } from '../../src/rooms.js';
import { snapshot } from '../src/sidebar';
import { crew } from './crew-fixture';

test('the sidebar shows each chef with its commis and who needs you', () => {
  const now = Date.now();
  const c = crew(now);
  try {
    const model = snapshot(c.env, now);
    assert.equal(model.badge, 2);
    assert.equal(model.orphans.length, 0);
    const [shop] = model.chefs;
    assert.equal(shop!.mark, '▲');
    assert.equal(shop!.needsYou, true);
    assert.equal(shop!.closed, false);
    assert.equal(shop!.detail, '4 crew · 2 needs you');
    assert.equal(shop!.cost, '$1.23');
    assert.equal(shop!.crew, 4);
    assert.deepEqual(shop!.groups.map((g) => [g.key, g.items.map((k) => k.room).sort()]), [['needs', ['shop-ask', 'shop-fail']], ['working', ['shop-work']], ['finished', ['shop-done']]]);
    const by = Object.fromEntries(shop!.groups.flatMap((g) => g.items).map((k) => [k.room, k]));
    assert.deepEqual(['shop-ask', 'shop-fail', 'shop-done', 'shop-work'].map((r) => by[r]!.mark), ['▲', '✘', '✦', '●']);
    const work = by['shop-work']!;
    assert.deepEqual([work.station, work.model, work.cost, work.color], ['passe', 'fable', '$1.23', 'rgb(95, 211, 154)']);
    assert.equal(by['shop-ask']!.station, '-');
    assert.match(by['shop-done']!.detail, /^reported, archives in \d+m$/);
    assert.equal(by['shop-ask']!.detail, 'asks: <img src=x onerror=alert(1)>');
  } finally {
    c.done();
  }
});

test('a closed chef is listed only while it has crew', () => {
  const now = Date.now();
  const c = crew(now);
  try {
    // No process has this id.
    createRoom({ room: 'gone', createdAt: now, chefPid: 2 ** 30 }, c.env);
    const chefs = () => snapshot(c.env, now).chefs.map((x) => [x.room, x.closed]).sort();
    assert.deepEqual(chefs(), [['shop', false]]);
    c.add('gone-one', { parent: 'gone', phase: 'working' });
    assert.deepEqual(chefs(), [['gone', true], ['shop', false]]);
  } finally {
    c.done();
  }
});

test('a heartbeat alone changes nothing', () => {
  const now = Date.now();
  const c = crew(now);
  try {
    const before = snapshot(c.env, now);
    updateRoom('shop-work', () => ({ supervisor: { pid: process.pid, beatAt: now + 5000 } }), c.env);
    assert.deepEqual(snapshot(c.env, now), before);
  } finally {
    c.done();
  }
});
