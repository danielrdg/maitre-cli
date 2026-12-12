import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKitty, readKitty, resolveTheme, themeFromKitty, themeText } from '../src/kitty';
import { THEMES, type Theme } from '../src/themes';
import { kittyImport, writeImport } from '../src/import-kitty';
import { parseSettings } from '../src/settings';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configFile } from '../../src/config.js';

// The user's kitty: the font, the padding, the cursor, copy on select and the opacity, with the colours included.
const USER_KITTY = ['include themes/mocha.conf', 'font_family Meslo LG M', 'font_size 9', 'window_padding_width 6 10', 'cursor_shape block', 'cursor_blink_interval 0', 'copy_on_select clipboard', 'background_opacity 0.75'].join('\n');

test('the import of the user\'s kitty gives the terminal settings that match it', () => {
  const read = files({ '/k/kitty.conf': USER_KITTY, '/k/themes/mocha.conf': themeText(MOCHA) });
  const { map, warnings: readWarnings } = readKitty('/k/kitty.conf', read);
  const imported = kittyImport(map);
  assert.deepEqual(readWarnings, []);
  assert.deepEqual(imported.terminal, { fontFamily: 'Meslo LG M, monospace', fontSize: 12, padding: [6, 10], cursorStyle: 'block', cursorBlink: false, copyOnSelect: true, opacity: 0.75, theme: 'kitty' });
  assert.deepEqual(imported.warnings, []);
  assert.deepEqual(parseSettings({ terminal: imported.terminal }).warnings, []);
  assert.deepEqual(resolveTheme('kitty', {}, io({ '/cfg/themes/kitty.conf': imported.theme! })).theme, MOCHA);
});

test('the import converts units and names, and says what it cannot', () => {
  const r = kittyImport(parseKitty('font_family family="Fira Code"\ncursor_shape beam\nwindow_padding_width 4 5 6 7\nscrollback_lines -1\nbackground_opacity 3\nbackground_image ~/x.png\ncopy_on_select primary').map);
  assert.deepEqual(r.terminal, { fontFamily: 'Fira Code, monospace', cursorStyle: 'bar', padding: [4, 5], scrollback: 100_000, opacity: 1 });
  assert.equal(r.theme, undefined);
  assert.equal(r.warnings.length, 4);
  assert.equal(kittyImport(parseKitty('font_family a; } b').map).terminal.fontFamily, undefined);
});

test('writing the import changes the terminal key and the theme file, and keeps the rest of config.json', () => {
  const home = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  try {
    const env = { MAITRE_CLI_HOME: home };
    writeFileSync(configFile(env), JSON.stringify({ failover: { enabled: false }, terminal: { sidebarWidth: 300, fontSize: 20 } }));
    const imported = kittyImport(parseKitty(USER_KITTY + '\nbackground #112233').map);
    writeImport(imported, env);
    const config = JSON.parse(readFileSync(configFile(env), 'utf8'));
    assert.deepEqual(config.failover, { enabled: false });
    assert.equal(config.terminal.sidebarWidth, 300);
    assert.equal(config.terminal.fontSize, 12);
    assert.match(readFileSync(join(home, 'themes', 'kitty.conf'), 'utf8'), /^background #112233$/m);
    writeFileSync(configFile(env), '{ not json');
    assert.throws(() => writeImport(imported, env));
    assert.equal(readFileSync(configFile(env), 'utf8'), '{ not json');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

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
  assert.equal(mine.file?.replaceAll('\\', '/'), '/cfg/themes/mine.conf');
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

test('names of Object.prototype members are not themes, colour keys or colours', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const r = resolveTheme(name, {}, io({}));
    assert.deepEqual(r.theme, MOCHA, name);
    assert.equal(r.warnings.length, 1, name);
  }
  const t = themeFromKitty(parseKitty('constructor #ffffff\n__proto__ #000000\ntoString #123456').map, MOCHA);
  assert.equal(t.count, 0);
  const file = resolveTheme('odd', {}, io({ '/cfg/themes/odd.conf': 'constructor #ffffff\n__proto__ #000000' }));
  assert.deepEqual(file.theme, MOCHA);
  assert.ok(file.warnings.some((w) => /no colours/.test(w)));
  // JSON.parse makes "__proto__" an own key, which an object literal would not.
  const c = parseSettings({ terminal: { colors: JSON.parse('{"constructor":"#ffffff","__proto__":"#000000","background":"#010101"}') } });
  assert.deepEqual(c.settings.colors, { background: '#010101' });
  assert.ok(c.warnings.length >= 1);
});

test('colour overrides go on top of the theme', () => {
  const over: Partial<Theme> = { background: '#000000' };
  const r = resolveTheme('nord', over, io({}));
  assert.equal(r.theme.background, '#000000');
  assert.equal(r.theme.foreground, THEMES.nord!.foreground);
});
