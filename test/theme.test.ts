import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, clean, clip, glyphs, lookOf, painter, visibleLength } from '../src/theme.js';

const look = (env: NodeJS.ProcessEnv, tty = true, platform: NodeJS.Platform = 'linux', rel = '6.0.0') => lookOf(env, tty, platform, rel);

test('colour: truecolor, 256 or none', () => {
  assert.equal(look({ COLORTERM: 'truecolor' }).color, 'truecolor');
  assert.equal(look({ TERM: 'xterm-kitty' }).color, 'truecolor');
  assert.equal(look({ TERM: 'xterm-256color' }).color, '256');
  assert.equal(look({ TERM_PROGRAM: 'Apple_Terminal', COLORTERM: 'truecolor' }).color, '256');
  assert.equal(look({ NO_COLOR: '1', COLORTERM: 'truecolor' }).color, 'none');
  assert.equal(look({ FORCE_COLOR: '0', COLORTERM: 'truecolor' }).color, 'none');
  assert.equal(look({ TERM: 'dumb' }).color, 'none');
  assert.equal(look({ COLORTERM: 'truecolor' }, false).color, 'none');
  assert.equal(look({ COLORTERM: 'truecolor', FORCE_COLOR: '1' }, false).color, 'truecolor');
});

test('windows: no TERM still gets colour; the classic console gets ASCII', () => {
  assert.deepEqual(look({}, true, 'win32', '10.0.22631'), { color: 'truecolor', unicode: false });
  assert.deepEqual(look({ WT_SESSION: 'x' }, true, 'win32', '10.0.22631'), { color: 'truecolor', unicode: true });
  assert.equal(look({}, true, 'win32', '6.1.7601').color, '256');
});

test('unicode follows the locale', () => {
  assert.equal(look({ LANG: 'pt_BR.UTF-8' }).unicode, true);
  assert.equal(look({ LANG: 'pt_BR.UTF-8', LC_ALL: 'C' }).unicode, false);
  assert.equal(look({ LANG: 'ja_JP.UTF-8' }).unicode, false);
  assert.equal(look({ LANG: 'en_US.UTF-8', MAITRE_ASCII: '1' }).unicode, false);
  assert.equal(look({}).unicode, false);
  assert.equal(look({ TERM: 'xterm' }).unicode, true);
});

test('ASCII glyphs are all ASCII', () => {
  assert.match(Object.values(glyphs({ color: 'none', unicode: false })).join(''), /^[\x20-\x7e]+$/);
});

test('width: colour codes count nothing, wide characters count two', () => {
  const p = painter({ color: 'truecolor', unicode: true });
  assert.equal(visibleLength(p.tone('gold', 'abc')), 3);
  assert.equal(visibleLength('漢字'), 4);
  assert.equal(visibleLength(clip(p.tone('gold', 'abcdefghij'), 5, p.look)), 5);
  assert.ok(visibleLength(clip('漢字漢字漢字', 6, p.look)) <= 6);
});

test('box lines all have the asked width', () => {
  for (const look of [{ color: 'truecolor', unicode: true }, { color: '256', unicode: true }, { color: 'none', unicode: false }] as const) {
    for (const l of box('a title that is much too long for this box', ['x', '---', 'long '.repeat(30), '漢字'.repeat(30)], 30, painter(look))) {
      assert.equal(visibleLength(l), 30, l);
    }
  }
});

test('clean strips escape sequences and control characters', () => {
  assert.equal(clean('a\x1b[2Jb\x1b]0;title\x07c\r\nd\x00'), 'abc d');
});
