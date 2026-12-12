import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionFor, bindingFor, keymap, label, sendLabel, type Action, type Keys } from '../src/keymap';

test('the key that sends an answer is named for the system', () => {
  assert.deepEqual(['darwin', 'linux', 'win32'].map(sendLabel), ['Cmd+Enter', 'Ctrl+Enter', 'Ctrl+Enter']);
});

const press = (key: string, code: string, ...mods: ('ctrl' | 'shift' | 'alt' | 'meta')[]): Keys => ({ key, code, ctrl: mods.includes('ctrl'), shift: mods.includes('shift'), alt: mods.includes('alt'), meta: mods.includes('meta') });
const PLATFORMS = ['linux', 'darwin', 'win32'];
const ACTIONS: Action[] = ['newTab', 'closeTab', 'nextTab', 'prevTab', 'gotoTab1', 'gotoTab2', 'gotoTab3', 'gotoTab4', 'gotoTab5', 'gotoTab6', 'gotoTab7', 'gotoTab8', 'gotoTab9', 'copy', 'paste', 'find', 'fontUp', 'fontDown', 'fontReset', 'newChef', 'toggleSidebar'];

test('every action has a key on every system, and no two share one', () => {
  for (const platform of PLATFORMS) {
    const table = keymap(platform);
    for (const action of ACTIONS) assert.ok(label(platform, action), `${platform} ${action}`);
    const combos = table.map((b) => [b.key, b.ctrl, b.shift, b.alt, b.meta].join(' '));
    assert.equal(new Set(combos).size, combos.length, platform);
  }
});

test('shortcuts follow the habit of each system', () => {
  for (const platform of ['linux', 'win32']) {
    assert.equal(actionFor(platform, press('T', 'KeyT', 'ctrl', 'shift')), 'newTab');
    assert.equal(actionFor(platform, press('W', 'KeyW', 'ctrl', 'shift')), 'closeTab');
    assert.equal(actionFor(platform, press('Tab', 'Tab', 'ctrl', 'shift')), 'prevTab');
    assert.equal(label(platform, 'newTab'), 'Ctrl+Shift+T');
  }
  assert.equal(actionFor('darwin', press('t', 'KeyT', 'meta')), 'newTab');
  assert.equal(actionFor('darwin', press('}', 'BracketRight', 'meta', 'shift')), 'nextTab');
  assert.equal(actionFor('darwin', press('T', 'KeyT', 'ctrl', 'shift')), undefined);
  assert.equal(label('darwin', 'newTab'), 'Cmd+T');
});

test('Ctrl with a letter stays with the shell, and so does undo', () => {
  for (const platform of ['linux', 'win32']) {
    assert.equal(actionFor(platform, press('c', 'KeyC', 'ctrl')), undefined);
    assert.equal(actionFor(platform, press('w', 'KeyW', 'ctrl')), undefined);
    assert.equal(actionFor(platform, press('_', 'Minus', 'ctrl', 'shift')), undefined);
  }
});

test('copy and paste are left to the system on macOS only', () => {
  assert.equal(bindingFor('darwin', press('c', 'KeyC', 'meta'))?.native, true);
  assert.equal(bindingFor('darwin', press('v', 'KeyV', 'meta'))?.native, true);
  assert.equal(bindingFor('linux', press('C', 'KeyC', 'ctrl', 'shift'))?.native, false);
  assert.equal(bindingFor('win32', press('V', 'KeyV', 'ctrl', 'shift'))?.native, false);
});

test('other layouts: the letter typed counts, digits count by their place', () => {
  // Dvorak types Y with the key that is T on QWERTY.
  assert.equal(actionFor('linux', press('Y', 'KeyT', 'ctrl', 'shift')), undefined);
  // Cyrillic types no Latin letter at all.
  assert.equal(actionFor('linux', press('Е', 'KeyT', 'ctrl', 'shift')), 'newTab');
  // AZERTY types "&" and "-" on the digit row.
  assert.equal(actionFor('linux', press('&', 'Digit1', 'alt')), 'gotoTab1');
  assert.equal(actionFor('linux', press('-', 'Digit6', 'alt')), 'gotoTab6');
  assert.equal(actionFor('linux', press('-', 'Digit6', 'ctrl')), 'fontDown');
  assert.equal(actionFor('linux', press('+', 'Equal', 'ctrl', 'shift')), 'fontUp');
});
