import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { say, talkFile } from '../../src/brigade.js';
import { crewTree } from '../../src/crew.js';
import { readRoom, updateRoom } from '../../src/rooms.js';
import { cleanLines } from '../src/look';
import { follow, roomHeader, roomPanel } from '../src/roomview';
import { findNode } from '../src/sidebar';
import { crew } from './crew-fixture';

test('the panel shows the question, the error or the report', () => {
  const c = crew();
  try {
    const panel = (room: string) => roomPanel(readRoom(room, c.env)!);
    assert.deepEqual(panel('shop-ask'), { kind: 'ask', text: '<img src=x onerror=alert(1)>' });
    assert.deepEqual(panel('shop-fail'), { kind: 'failed', text: 'failed (error): it broke' });
    assert.deepEqual(panel('shop-done'), { kind: 'report', text: 'done\n  and tested' });
    assert.deepEqual(panel('shop-work'), { kind: 'none', text: '' });
  } finally {
    c.done();
  }
});

test('the header has the cost of each station, and says when the room is archived', () => {
  const c = crew();
  try {
    const header = () => roomHeader(readRoom('shop-work', c.env)!, findNode(crewTree(c.env), 'shop-work'));
    const open = header();
    assert.match(open.detail, /^working/);
    assert.deepEqual([open.repo, open.branch, open.account, open.archived], ['/code/shop', 'crew/shop-work', '-', false]);
    assert.deepEqual(open.costs, [{ station: 'passe', cost: '$1.23' }]);
    assert.equal(open.total, '$1.23');
    updateRoom('shop-work', () => ({ archivedAt: Date.now() }), c.env);
    assert.deepEqual([header().detail, header().archived], ['archived', true]);
  } finally {
    c.done();
  }
});

test('the header says the state once: the reason takes the place of the bare state', () => {
  const c = crew();
  try {
    updateRoom('shop-work', () => ({ phase: 'napping', napReason: 'uncommitted changes (1 file)' }), c.env);
    const h = roomHeader(readRoom('shop-work', c.env)!, findNode(crewTree(c.env), 'shop-work'));
    assert.equal(h.detail, 'napping: uncommitted changes (1 file)');
  } finally {
    c.done();
  }
});

test('the talk is read as it grows', () => {
  const c = crew();
  try {
    say('shop-work', { role: 'passe', kind: 'say', text: 'one\n\x1b[31mtwo', model: 'fable' }, c.env);
    const first = follow('shop-work', c.env, 0);
    assert.deepEqual(first.lines.map((l) => [l.role, l.model, l.kind, l.text, l.color]), [['passe', 'fable', 'say', 'one\ntwo', 'rgb(217, 164, 65)']]);
    assert.match(first.lines[0]!.time, /^\d\d:\d\d$/);
    assert.deepEqual(follow('shop-work', c.env, first.next).lines, []);
    say('shop-work', { role: 'cuisinier', kind: 'tool', text: 'Bash\nls' }, c.env);
    assert.deepEqual(follow('shop-work', c.env, first.next).lines.map((l) => l.text), ['Bash ls']);
  } finally {
    c.done();
  }
});

test('text keeps its indentation and its lines, and nothing that controls a display', () => {
  assert.equal(cleanLines('\n\n- a  \r\n\t- b\x07‮\n\n```\n    x\ty\n```\n \n'), '- a\n    - b\n\n```\n    x    y\n```');
  assert.equal(cleanLines('  indented'), '  indented');
});

test('a line of the talk that is not an object is skipped, and the talk goes on', () => {
  const c = crew();
  try {
    const file = talkFile('shop-work', c.env);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, 'null\n');
    say('shop-work', { role: 'passe', kind: 'say', text: 'still here' }, c.env);
    const first = follow('shop-work', c.env, 0);
    assert.deepEqual(first.lines.map((l) => l.text), ['still here']);
    assert.deepEqual(follow('shop-work', c.env, first.next).lines, []);
    appendFileSync(file, '{"role":"passe","kind":"odd","text":"no time"}\n');
    assert.deepEqual(follow('shop-work', c.env, first.next).lines.map((l) => [l.time, l.kind, l.text]), [['', 'say', 'no time']]);
  } finally {
    c.done();
  }
});
