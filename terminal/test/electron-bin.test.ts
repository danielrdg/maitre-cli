import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { electronBinary, electronMissing } from '../src/electron-bin';

const dir = join('node_modules', 'electron');

test('the binary has the name of each system', () => {
  assert.equal(electronBinary('linux'), 'electron');
  assert.equal(electronBinary('darwin'), 'Electron.app/Contents/MacOS/Electron');
  assert.equal(electronBinary('win32'), 'electron.exe');
});

for (const platform of ['linux', 'darwin', 'win32']) {
  test(`electronMissing on ${platform}`, () => {
    const binary = join(dir, 'dist', electronBinary(platform));
    const pathTxt = join(dir, 'path.txt');
    const without = (gone: string) => (p: string) => p !== gone;
    assert.equal(electronMissing(dir, platform, () => true, {}), undefined);

    const noBinary = electronMissing(dir, platform, without(binary), {})!;
    assert.ok(noBinary.startsWith(`Electron's binary is missing: ${binary}\n`));
    assert.match(noBinary, /node node_modules\/electron\/install\.js/);

    assert.ok(electronMissing(dir, platform, without(pathTxt), {})!.includes(pathTxt));
    assert.equal(electronMissing(dir, platform, () => false, { ELECTRON_OVERRIDE_DIST_PATH: '/x' }), undefined);
  });
}

test('the runner stops with the instruction and writes nothing when the binary is absent', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'maitre-electron-'));
  try {
    const env = { ...process.env };
    delete env.ELECTRON_OVERRIDE_DIST_PATH;
    const r = spawnSync(process.execPath, [join(__dirname, '..', 'check-electron.cjs')], { cwd: tmp, encoding: 'utf8', env });
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(join('node_modules', 'electron', 'dist', electronBinary(process.platform))), r.stderr);
    assert.match(r.stderr, /node node_modules\/electron\/install\.js/);
    assert.deepEqual(readdirSync(tmp), []);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
