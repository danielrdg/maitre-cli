import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrast, luminance, mix, parseColor, readable, rgba } from '../src/colors';
import { DEFAULT_THEME, THEME_KEYS, THEMES, themeName } from '../src/themes';

test('every built-in theme has the 22 colours, each a colour', () => {
  assert.equal(THEME_KEYS.length, 22);
  assert.equal(Object.keys(THEMES).length, 10);
  for (const [name, theme] of Object.entries(THEMES)) {
    assert.deepEqual(Object.keys(theme).sort(), [...THEME_KEYS].sort(), name);
    for (const [k, v] of Object.entries(theme)) assert.equal(parseColor(v), v, `${name}.${k}`);
  }
});

test("Catppuccin Mocha is the default and has the values of the user's kitty", () => {
  assert.equal(DEFAULT_THEME, 'catppuccin-mocha');
  const t = THEMES[DEFAULT_THEME]!;
  assert.deepEqual([t.background, t.foreground, t.cursor, t.selectionBackground, t.black], ['#1e1e2e', '#cdd6f4', '#f5e0dc', '#585b70', '#45475a']);
});

test('only a hex colour is a colour', () => {
  for (const bad of ['red', '#12345', '#1234567', 'url(x)', '#fff;}', '', 7, undefined, '#ggg']) assert.equal(parseColor(bad), undefined, String(bad));
  assert.equal(parseColor('#FFF'), '#ffffff');
  assert.equal(parseColor(' #1E1E2E '), '#1e1e2e');
});

test('contrast, mix and readable', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  assert.equal(luminance('#000000'), 0);
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(rgba('#ff0000', 0.5), 'rgba(255, 0, 0, 0.5)');
  assert.notEqual(readable('#ffffff', ['#ffffff'], 4.5), '#ffffff');
  assert.ok(contrast(readable('#d9a441', ['#fdf6e3'], 3), '#fdf6e3') >= 3);
  assert.equal(readable('#000000', ['#ffffff'], 4.5), '#000000');
});

test('theme names ignore case and spaces', () => {
  assert.equal(themeName(' Catppuccin Mocha '), 'catppuccin-mocha');
});
