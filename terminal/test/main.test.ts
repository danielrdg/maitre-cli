// The built main process, with stand-ins for Electron and node-pty: what it does with the page's messages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configFile } from '../../src/config.js';
import { updateRoom } from '../../src/rooms.js';
import { until } from '../../test/sandbox.js';
import { CH, type Look, type PageSettings } from '../src/api';
import { crew } from './crew-fixture';
import { stubElectron } from './electron-stub';

test('the main process answers its own page only, and checks what it is sent', async () => {
  const c = crew();
  const folder = mkdtempSync(join(tmpdir(), 'maitre-term-cwd-'));
  process.env.MAITRE_CLI_HOME = c.env.MAITRE_CLI_HOME;
  // The look is read when the window is made, so the config is written before. A see-through window is not
  // made on Windows, which the next test file checks.
  writeFileSync(configFile(c.env), JSON.stringify({ terminal: { opacity: 0.5, theme: 'nord' } }));
  Object.assign(process.env, { MAITRE_TERMINAL_ARGC: '4', MAITRE_TERMINAL_ARG_0: '--working-directory', MAITRE_TERMINAL_ARG_1: folder, MAITRE_TERMINAL_ARG_2: '-e', MAITRE_TERMINAL_ARG_3: 'htop' });
  const stub = stubElectron();
  const { page, sent } = stub;
  try {
    stub.start();
    await sleep(0);
    const options = stub.windows[0]! as { webPreferences: Record<string, unknown>; transparent: boolean; backgroundColor: string };
    assert.deepEqual([options.webPreferences.contextIsolation, options.webPreferences.nodeIntegration, options.webPreferences.sandbox], [true, false, true]);
    assert.equal(options.transparent, process.platform !== 'win32');
    if (process.platform !== 'win32') {
      assert.equal(options.backgroundColor, '#00000000');
      const start = page(CH.settings) as PageSettings;
      assert.equal(start.look.transparent, true);
      assert.equal(start.look.vars.bg, '#2e3440');
      assert.deepEqual(start.notices, []);
    }

    assert.equal(stub.handlers.get(CH.ptyOpen)!({ sender: {} }, { cols: 80, rows: 24 }), undefined);
    assert.ok('error' in (page(CH.ptyOpen, { cols: 0, rows: 24 }) as object));
    // The launch line's command runs in the first tab, in the folder asked for; the next tab is the shell.
    const { id, closeOnExit, title } = page(CH.ptyOpen, { cols: 80, rows: 24 }) as { id: number; closeOnExit: boolean; title: string };
    assert.deepEqual([closeOnExit, title], [true, 'htop']);
    assert.deepEqual([stub.spawned[0]!.file, stub.spawned[0]!.cwd], ['htop', folder]);
    const second = page(CH.ptyOpen, { cols: 80, rows: 24 }) as { closeOnExit?: boolean };
    assert.equal(second.closeOnExit, undefined);
    assert.equal(stub.spawned[1]!.cwd, folder);
    assert.notEqual(stub.spawned[1]!.file, 'htop');
    assert.equal(stub.spawned[0]!.args.length, 0);

    page(CH.ptyWrite, id, 'ls\r');
    page(CH.ptyWrite, id, 7);
    page(CH.ptyWrite, 99, 'x');
    assert.deepEqual(stub.written, ['ls\r']);
    stub.emit('out');
    assert.deepEqual(sent.at(-1), [CH.ptyData, 2, 'out']);

    page(CH.linkOpen, 'file:///etc/passwd');
    page(CH.linkOpen, 'https://example.com');
    assert.deepEqual(stub.opened, ['https://example.com']);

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

    // The config changing reaches the page without a restart; a half-written one changes nothing.
    sent.length = 0;
    writeFileSync(configFile(c.env), JSON.stringify({ terminal: { opacity: 0.5, theme: 'dracula' } }));
    await until(() => sent.some((m) => m[0] === CH.look), 'the new look', 10_000);
    const look = sent.find((m) => m[0] === CH.look) as [string, Look, string[]];
    assert.equal(look[1].vars.bg, '#282a36');
    assert.equal(look[1].settings.theme, 'dracula');
    sent.length = 0;
    writeFileSync(configFile(c.env), '{ not json');
    await sleep(400);
    assert.equal(sent.filter((m) => m[0] === CH.look).length, 0);
  } finally {
    stub.stop();
    for (const k of Object.keys(process.env)) if (k.startsWith('MAITRE_TERMINAL_')) delete process.env[k];
    rmSync(folder, { recursive: true, force: true });
    c.done();
  }
});
