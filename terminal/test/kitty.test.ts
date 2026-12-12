import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKitty, readKitty, resolveTheme, themeFromKitty, themeText } from '../src/kitty';
import { THEMES, type Theme } from '../src/themes';

const MOCHA = THEMES['catppuccin-mocha']!;
const files = (o: Record<string, string>) => (p: string) => {
  const t = o[p.replaceAll('\\', '/')];
  if (t === undefined) throw new Error('ENOENT');
  return t;
};
const io = (o: Record<string, string>) => ({ themesDir: '/cfg/themes', home: '/home/u', read: files(o) });

test('comments, blank lines and unknown keys are ignored, and the last line wins', () => {
  const p = parseKitty('# a comment\n\nbackground #111111\nfont_size 9\nbackground #222222\nweird_key some value\n');
  assert.equal(p.map.get('background'), '#222222');
  assert.equal(p.map.get('font_size'), '9');
  const { theme, warnings } = themeFromKitty(p.map, MOCHA);
  assert.equal(theme.background, '#222222');
  assert.deepEqual(warnings, []);
});

test('include is followed, with a loop and a missing file survived', () => {
  const r = readKitty('/a/kitty.conf', files({ '/a/kitty.conf': 'include b.conf\nbackground #333333', '/a/b.conf': 'background #111111\ncolor0 #000000\ninclude kitty.conf' }));
  assert.equal(r.map.get('background'), '#333333');
  assert.equal(r.map.get('color0'), '#000000');
  assert.ok(r.warnings.some((w) => /loop/.test(w)));
  const g = readKitty('/a/kitty.conf', files({ '/a/kitty.conf': 'globinclude x*.conf\ninclude gone.conf' }));
  assert.equal(g.warnings.length, 2);
});

test('an invalid colour warns and keeps the base; none keeps it too', () => {
  const { theme, warnings } = themeFromKitty(parseKitty('background red\nforeground #abc\ncursor_text_color background\nselection_foreground none').map, MOCHA);
  assert.equal(theme.background, MOCHA.background);
  assert.equal(theme.foreground, '#aabbcc');
  assert.equal(theme.cursorAccent, MOCHA.cursorAccent);
  assert.equal(warnings.length, 1);
});

test('themeText writes a file that reads back to the same theme', () => {
  const back = themeFromKitty(parseKitty(themeText(THEMES.nord!)).map, MOCHA);
  assert.deepEqual(back.theme, THEMES.nord);
  assert.equal(back.count, 22);
});

test('a theme is a built-in, a file in themes/, an absolute path or ~/', () => {
  const o = { '/cfg/themes/mine.conf': 'background #010203', '/abs/t.conf': 'background #040506', '/home/u/t.conf': 'background #070809' };
  assert.equal(resolveTheme('Nord', {}, io(o)).theme.background, THEMES.nord!.background);
  const mine = resolveTheme('mine', {}, io(o));
  assert.equal(mine.theme.background, '#010203');
  assert.equal(mine.file, '/cfg/themes/mine.conf');
  assert.equal(mine.theme.foreground, MOCHA.foreground);
  assert.equal(resolveTheme('/abs/t.conf', {}, io(o)).theme.background, '#040506');
  assert.equal(resolveTheme('~/t.conf', {}, io(o)).theme.background, '#070809');
});

test('a missing, empty or odd theme falls back to the default with a warning', () => {
  const o = { '/cfg/themes/empty.conf': '# nothing\nfont_size 9' };
  for (const name of ['absent', 'empty', '../x', 'a/b', '-x']) {
    const r = resolveTheme(name, {}, io(o));
    assert.deepEqual(r.theme, MOCHA, name);
    assert.equal(r.warnings.length, 1, name);
  }
  assert.equal(resolveTheme('../x', {}, io(o)).file, undefined);
});

test('colour overrides go on top of the theme', () => {
  const over: Partial<Theme> = { background: '#000000' };
  const r = resolveTheme('nord', over, io({}));
  assert.equal(r.theme.background, '#000000');
  assert.equal(r.theme.foreground, THEMES.nord!.foreground);
});
