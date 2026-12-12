import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configFile } from '../../src/config.js';
import { clampFont, clampSidebar } from '../src/layout';
import { DEFAULTS, loadSettings, parseSettings } from '../src/settings';

test('valid values are taken', () => {
  const terminal = { fontFamily: 'Fira Code', fontSize: 16, sidebarWidth: 300, shell: 'fish', shellArgs: ['-i'] };
  assert.deepEqual(parseSettings({ terminal }), { settings: terminal, warnings: [] });
});

test('each invalid value is ignored, with one warning', () => {
  const bad = { fontFamily: 'a; } body { x', fontSize: 500, sidebarWidth: '300', shell: '', shellArgs: ['-l', 3] };
  for (const [key, value] of Object.entries(bad)) {
    assert.deepEqual(parseSettings({ terminal: { [key]: value } }), { settings: DEFAULTS, warnings: [`config.json: ignoring invalid terminal.${key}`] });
  }
});

test('a missing key or something that is not an object gives the defaults', () => {
  for (const raw of [undefined, null, 'x', {}, { crew: {} }, { terminal: {} }]) assert.deepEqual(parseSettings(raw), { settings: DEFAULTS, warnings: [] });
  assert.deepEqual(parseSettings({ terminal: 'big' }).settings, DEFAULTS);
  assert.equal(parseSettings({ terminal: 'big' }).warnings.length, 1);
});

test('settings are read from the config.json of the CLI', () => {
  const home = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  try {
    const env = { MAITRE_CLI_HOME: home };
    assert.deepEqual(loadSettings(env).settings, DEFAULTS);
    writeFileSync(configFile(env), '{ "terminal": { "fontSize": 20 } }');
    assert.equal(loadSettings(env).settings.fontSize, 20);
    writeFileSync(configFile(env), '{ not json');
    assert.deepEqual(loadSettings(env).settings, DEFAULTS);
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
