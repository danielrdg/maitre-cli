import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrast } from '../src/colors';
import { fitStyle } from '../src/layout';
import { chromeVars, windowTransparent, xtermTheme } from '../src/look';
import { THEMES } from '../src/themes';

test('a window is see-through below 1, except on Windows, which says so', () => {
  for (const p of ['linux', 'darwin']) assert.deepEqual(windowTransparent(0.75, p), { transparent: true });
  const w = windowTransparent(0.75, 'win32');
  assert.equal(w.transparent, false);
  assert.match(w.warning!, /Windows cannot make a framed window see-through/);
  assert.deepEqual(windowTransparent(1, 'linux'), { transparent: false });
  assert.deepEqual(windowTransparent(1, 'win32'), { transparent: false });
});

test('on every theme the text reads on the background and the panel, and the tones are seen', () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    const v = chromeVars(theme, 1, false);
    for (const k of ['fg', 'dim']) for (const b of ['bg', 'panel']) assert.ok(contrast(v[k]!, v[b]!) >= 4.5, `${name} ${k} on ${b}`);
    for (const k of ['gold', 'neon', 'green', 'blue', 'red', 'accent']) for (const b of ['bg', 'panel']) assert.ok(contrast(v[k]!, v[b]!) >= 3, `${name} ${k} on ${b}`);
    assert.equal(v.grey, v.dim);
    assert.equal(v.cream, v.fg);
  }
});

test('on a light theme the CLI tones are darkened', () => {
  assert.notEqual(chromeVars(THEMES['solarized-light']!, 1, false).gold, '#d9a441');
  assert.equal(chromeVars(THEMES['catppuccin-mocha']!, 1, false).gold, '#d9a441');
});

test('opaque chrome has no see-through colour; a see-through window gets a more opaque sidebar than shell', () => {
  const opaque = chromeVars(THEMES.nord!, 0.5, false);
  for (const k of ['bg-a', 'bg-chrome', 'panel-chrome']) assert.match(opaque[k]!, /, 1\)$/, k);
  const clear = chromeVars(THEMES.nord!, 0.5, true);
  assert.match(clear['bg-a']!, /, 0\.5\)$/);
  assert.match(clear['bg-chrome']!, /, 0\.75\)$/);
});

test('xterm gets a clear background and the image fits as asked', () => {
  assert.equal(xtermTheme(THEMES.nord!).background, '#2e344000');
  assert.deepEqual(fitStyle('tile'), { size: 'auto', repeat: 'repeat', position: 'top left' });
  assert.equal(fitStyle('cover').size, 'cover');
  assert.equal(fitStyle('center').size, 'auto');
});
