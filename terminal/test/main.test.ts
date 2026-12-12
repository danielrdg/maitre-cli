// The built main process, with stand-ins for Electron and node-pty: what it does with the page's messages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { updateRoom } from '../../src/rooms.js';
import { until } from '../../test/sandbox.js';
import { CH } from '../src/api';
import { crew } from './crew-fixture';

type Handler = (e: { sender: unknown }, ...args: unknown[]) => unknown;

test('the main process answers its own page only, and checks what it is sent', async () => {
  const c = crew();
  process.env.MAITRE_CLI_HOME = c.env.MAITRE_CLI_HOME;
  const handlers = new Map<string, Handler>();
  const quitting: (() => void)[] = [];
  const sent: unknown[][] = [];
  const opened: string[] = [];
  const written: string[] = [];
  let preferences: Record<string, unknown> = {};
  let windowOptions: Record<string, unknown> = {};
  let data: (d: string) => void = () => {};

  const webContents = { send: (...args: unknown[]) => sent.push(args), setWindowOpenHandler: () => {}, on: () => {} };
  class BrowserWindow {
    webContents = webContents;
    constructor(options: { webPreferences: Record<string, unknown> }) {
      preferences = options.webPreferences;
      windowOptions = options;
    }
    isDestroyed = () => false;
    isFocused = () => true;
    loadFile = async () => {};
  }
  const register = (channel: string, fn: Handler) => handlers.set(channel, fn);
  const electron = {
    app: { whenReady: async () => {}, on: (name: string, fn: () => void) => name === 'before-quit' && quitting.push(fn), quit: () => {}, setAppUserModelId: () => {} },
    BrowserWindow,
    ipcMain: { handle: register, on: register },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1000, height: 700 } }) },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => null },
    session: { defaultSession: { setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {} } },
    shell: { openExternal: async (url: string) => opened.push(url) },
    clipboard: { readText: () => 'clip', writeText: () => {} },
    dialog: {},
    Notification: { isSupported: () => false },
  };
  const nodePty = { spawn: () => ({ onData: (fn: (d: string) => void) => (data = fn), onExit: () => {}, write: (d: string) => written.push(d), resize: () => {}, kill: () => {} }) };

  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const load = loader._load;
  loader._load = function (request, ...rest) {
    if (request === 'electron') return electron;
    if (request === 'node-pty') return nodePty;
    return load.call(this, request, ...rest);
  };
  try {
    require(join(__dirname, '..', 'main.cjs'));
    await sleep(0);
    assert.deepEqual([preferences.contextIsolation, preferences.nodeIntegration, preferences.sandbox], [true, false, true]);
    // The window is cut to the work area, with room for the title bar.
    assert.deepEqual([windowOptions.width, windowOptions.height, windowOptions.minHeight], [1000, 652, 360]);

    const page = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: webContents }, ...args);
    assert.equal(handlers.get(CH.ptyOpen)!({ sender: {} }, { cols: 80, rows: 24 }), undefined);

    assert.ok('error' in (page(CH.ptyOpen, { cols: 0, rows: 24 }) as object));
    const { id } = page(CH.ptyOpen, { cols: 80, rows: 24 }) as { id: number };
    page(CH.ptyWrite, id, 'ls\r');
    page(CH.ptyWrite, id, 7);
    page(CH.ptyWrite, 99, 'x');
    assert.deepEqual(written, ['ls\r']);
    data('out');
    assert.deepEqual(sent.at(-1), [CH.ptyData, id, 'out']);

    page(CH.linkOpen, 'file:///etc/passwd');
    page(CH.linkOpen, 'https://example.com');
    assert.deepEqual(opened, ['https://example.com']);

    assert.equal((page(CH.crew) as { badge: number }).badge, 2);
    assert.ok('error' in (page(CH.roomOpen, '../x') as object));
    assert.equal((page(CH.roomOpen, 'shop-ask') as { panel: { kind: string } }).panel.kind, 'ask');
    assert.equal(((await page(CH.answer, '../x', 'yes')) as { ok: boolean }).ok, false);
    assert.equal(((await page(CH.answer, 'shop-ask', '  ')) as { ok: boolean }).ok, false);

    // A change in the state directory reaches the page by itself.
    sent.length = 0;
    updateRoom('shop-ask', () => ({ question: 'and now?' }), c.env);
    await until(() => sent.some((m) => m[0] === CH.roomUpdate) && sent.some((m) => m[0] === CH.crewChanged), 'the change');
    const update = sent.find((m) => m[0] === CH.roomUpdate) as [string, string, { panel: { text: string } }];
    assert.equal(update[2].panel.text, 'and now?');
  } finally {
    loader._load = load;
    for (const stop of quitting) stop();
    c.done();
  }
});
