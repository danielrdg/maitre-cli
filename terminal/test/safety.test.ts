// What keeps the app safe, checked in the files themselves: nothing here can open a window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (...parts: string[]) => readFileSync(join(root, ...parts), 'utf8');

test('no code turns off a protection or puts text in the page as markup', () => {
  const files = [...readdirSync(join(root, 'src')).map((f) => join('src', f)), 'build.mjs', 'test.mjs', 'package.json'];
  for (const file of files) {
    for (const banned of ['no-sandbox', 'sandbox: false', 'nodeIntegration: true', 'contextIsolation: false', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'createContextualFragment', 'document.write']) {
      assert.ok(!read(file).includes(banned), `${file} contains ${banned}`);
    }
  }
});

test('the window is sandboxed and the page may load only itself', () => {
  assert.match(read('src', 'main.ts'), /contextIsolation: true, nodeIntegration: false, sandbox: true/);
  const csp = /Content-Security-Policy" content="([^"]*)"/.exec(read('src', 'index.html'))?.[1] ?? '';
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
  // The background image is data: read by the main process: no file: and nothing remote.
  assert.match(csp, /img-src 'self' data:;/);
  assert.ok(!/file:|https?:|\*/.test(csp), 'the policy names no file, remote or wildcard source');
});

test('the preload bundle requires nothing but electron', () => {
  const preload = read('dist', 'preload.cjs');
  assert.ok(!preload.includes('__filename'));
  assert.deepEqual([...new Set(preload.match(/require\([^)]*\)/g))], ['require("electron")']);
});
