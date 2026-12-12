import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configFile } from '../../src/config.js';
import { clampFont, clampSidebar, toCopy } from '../src/layout';
import { DEFAULTS, loadSettings, parseSettings } from '../src/settings';

test('valid values are taken', () => {
  const terminal = {
    fontFamily: 'Fira Code, "Meslo LG M", monospace',
    fontSize: 16,
    sidebarWidth: 300,
    lineHeight: 1.2,
    padding: [6, 10],
    cursorStyle: 'bar',
    cursorBlink: false,
    copyOnSelect: true,
    scrollback: 500,
    theme: 'nord',
    colors: { background: '#000', cursor_text_color: '#ffffff' },
    opacity: 0.75,
    backgroundImage: '~/pic.png',
    backgroundImageOpacity: 0.5,
    backgroundImageFit: 'tile',
    shell: 'fish',
    shellArgs: ['-i'],
  };
  const { settings, warnings } = parseSettings({ terminal });
  assert.deepEqual(warnings, []);
  assert.deepEqual(settings, { ...terminal, padding: { vertical: 6, horizontal: 10 }, colors: { background: '#000000', cursorAccent: '#ffffff' } });
  assert.deepEqual(parseSettings({ terminal: { padding: 4 } }).settings.padding, { vertical: 4, horizontal: 4 });
});

test('a number out of range is moved to the limit, with a warning', () => {
  assert.deepEqual(parseSettings({ terminal: { fontSize: 500 } }), { settings: { ...DEFAULTS, fontSize: 72 }, warnings: ['config.json: terminal.fontSize out of range, using 72'] });
  assert.equal(parseSettings({ terminal: { opacity: 0 } }).settings.opacity, 0.1);
  assert.equal(parseSettings({ terminal: { opacity: 7 } }).settings.opacity, 1);
  assert.equal(parseSettings({ terminal: { lineHeight: 0.5 } }).settings.lineHeight, 1);
  assert.deepEqual(parseSettings({ terminal: { padding: [-3, 500] } }).settings.padding, { vertical: 0, horizontal: 100 });
  assert.equal(parseSettings({ terminal: { scrollback: 1e9 } }).settings.scrollback, 100_000);
});

test('a wrong type is ignored, with one warning', () => {
  const bad = { fontFamily: '', fontSize: '12', sidebarWidth: '300', shell: '', shellArgs: ['-l', 3], cursorStyle: 'beam', cursorBlink: 'no', copyOnSelect: 1, opacity: 'x', theme: 3, colors: 'red', padding: 'big', backgroundImageFit: 'stretch' };
  for (const [key, value] of Object.entries(bad)) {
    assert.deepEqual(parseSettings({ terminal: { [key]: value } }), { settings: DEFAULTS, warnings: [`config.json: ignoring invalid terminal.${key}`] }, key);
  }
  assert.equal(parseSettings({ terminal: { backgroundImage: 'pic.png' } }).warnings.length, 1);
  const c = parseSettings({ terminal: { colors: { background: 'red', foreground: '#fff;}', bogus: '#000000' } } });
  assert.deepEqual(c.settings.colors, {});
  assert.equal(c.warnings.length, 3);
});

test('a font name cannot carry CSS', () => {
  for (const bad of ['a; } body {', 'x\\y', '"a', "it's", 'a</style>', 'a{b}', 'url(x)', 'a\nb']) {
    assert.equal(parseSettings({ terminal: { fontFamily: bad } }).settings.fontFamily, DEFAULTS.fontFamily, bad);
  }
  assert.equal(parseSettings({ terminal: { fontFamily: "'Fira Code', monospace" } }).settings.fontFamily, "'Fira Code', monospace");
});

test('a missing key or something that is not an object gives the defaults', () => {
  for (const raw of [undefined, null, 'x', {}, { crew: {} }, { terminal: {} }]) assert.deepEqual(parseSettings(raw), { settings: DEFAULTS, warnings: [] });
  assert.deepEqual(parseSettings({ terminal: 'big' }).settings, DEFAULTS);
  assert.equal(parseSettings({ terminal: 'big' }).warnings.length, 1);
});

test('settings are read from the config.json of the CLI, and its state is told', () => {
  const home = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  try {
    const env = { MAITRE_CLI_HOME: home };
    assert.equal(loadSettings(env).state, 'missing');
    assert.deepEqual(loadSettings(env).settings, DEFAULTS);
    writeFileSync(configFile(env), '{ "terminal": { "fontSize": 20 } }');
    assert.equal(loadSettings(env).settings.fontSize, 20);
    assert.equal(loadSettings(env).state, 'ok');
    writeFileSync(configFile(env), '{ not json');
    assert.deepEqual(loadSettings(env).settings, DEFAULTS);
    assert.equal(loadSettings(env).state, 'invalid');
    assert.match(loadSettings(env).warnings[0]!, /could not read/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('the sidebar stays between its minimum and half the window', () => {
  assert.equal(clampSidebar(10, 1200), 120);
  assert.equal(clampSidebar(300, 1200), 300);
  assert.equal(clampSidebar(900, 1200), 600);
  assert.equal(clampSidebar(300, 100), 120);
  assert.equal(clampFont(3), 6);
  assert.equal(clampFont(100), 72);
});

test('a selection is copied only when asked for, and an empty one never', () => {
  assert.equal(toCopy(true, ''), undefined);
  assert.equal(toCopy(false, 'x'), undefined);
  assert.equal(toCopy(true, 'x'), 'x');
});
