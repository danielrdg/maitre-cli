// A theme named like a member of Object.prototype must fall back with a notice, not stop the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { configFile } from '../../src/config.js';
import { CH, type PageSettings } from '../src/api';
import { crew } from './crew-fixture';
import { stubElectron } from './electron-stub';

test('the window is made with the default theme and a notice when the theme is "constructor"', async () => {
  const c = crew();
  process.env.MAITRE_CLI_HOME = c.env.MAITRE_CLI_HOME;
  writeFileSync(configFile(c.env), '{"terminal":{"theme":"constructor","colors":{"__proto__":"#ffffff"}}}');
  const stub = stubElectron();
  try {
    stub.start();
    await sleep(0);
    assert.equal(stub.windows.length, 1);
    const start = stub.page(CH.settings) as PageSettings;
    assert.equal(start.look.vars.bg, '#1e1e2e');
    assert.ok(start.notices.length >= 1);
  } finally {
    stub.stop();
    c.done();
  }
});
