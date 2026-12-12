// On Windows a framed window cannot be see-through: it stays opaque and says so. This file runs in a process of its
// own, so that the platform it claims to be is not seen by the other tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { configFile } from '../../src/config.js';
import { CH, type PageSettings } from '../src/api';
import { crew } from './crew-fixture';
import { stubElectron } from './electron-stub';

test('on Windows the window stays opaque, with the notice, and no shell is opened', async () => {
  const c = crew();
  process.env.MAITRE_CLI_HOME = c.env.MAITRE_CLI_HOME;
  writeFileSync(configFile(c.env), JSON.stringify({ terminal: { opacity: 0.5 } }));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const stub = stubElectron();
  try {
    stub.start();
    await sleep(0);
    const options = stub.windows[0]!;
    assert.notEqual(options.transparent, true);
    const start = stub.page(CH.settings) as PageSettings;
    assert.equal(start.look.transparent, false);
    for (const [k, v] of Object.entries(start.look.vars)) if (v.startsWith('rgba')) assert.match(v, /, 1\)$/, k);
    assert.ok(start.notices.some((n) => /Windows cannot make a framed window see-through/.test(n)));
    assert.equal(stub.spawned.length, 0);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    stub.stop();
    c.done();
  }
});
