import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionArgs, cliCommand, runCli } from '../src/cli';

const has = (...files: string[]) => (f: string) => files.includes(f);

test('maitre-cli is found on PATH on Linux and macOS', () => {
  for (const platform of ['linux', 'darwin'] as const) {
    assert.deepEqual(cliCommand({ PATH: '/a:/b' }, platform, has('/b/maitre-cli')), ['/b/maitre-cli']);
    assert.equal(cliCommand({ PATH: '/a' }, platform, has()), undefined);
  }
});

test('on Windows the npm shim is run with the node on PATH, never with Electron', () => {
  const env = { Path: 'C:\\npm;C:\\nodejs' };
  const js = 'C:\\npm\\node_modules\\maitre-cli\\bin\\maitre-cli.js';
  assert.deepEqual(cliCommand(env, 'win32', has('C:\\npm\\maitre-cli.cmd', 'C:\\nodejs\\node.exe', js)), ['C:\\nodejs\\node.exe', js]);
  assert.equal(cliCommand(env, 'win32', has('C:\\npm\\maitre-cli.cmd', js)), undefined);
  assert.equal(cliCommand(env, 'win32', has('C:\\npm\\maitre-cli.cmd', 'C:\\nodejs\\node.exe')), undefined);
  assert.deepEqual(cliCommand(env, 'win32', has('C:\\npm\\maitre-cli.exe')), ['C:\\npm\\maitre-cli.exe']);
  assert.equal(cliCommand(env, 'win32', has()), undefined);
});

test('running it gives what it said, or why it refused', async () => {
  const program = (code: string) => [process.execPath, '-e', code];
  // The arguments arrive whole: no shell reads them.
  assert.deepEqual(await runCli(program('console.log(process.argv[1])'), ['$(echo no) "q"'], process.env), { ok: true, text: '$(echo no) "q"' });
  assert.deepEqual(await runCli(program('console.error("maitre-cli: shop-a is still working"); process.exit(1)'), [], process.env), { ok: false, text: 'shop-a is still working' });
  assert.equal((await runCli(['/no/such/program'], [], process.env)).ok, false);
});

test('each action is the command a person would type', () => {
  assert.deepEqual(actionArgs('answer', 'shop-a', '--yes'), ['crew', 'answer', 'shop-a', '--yes']);
  assert.deepEqual(actionArgs('relink', 'shop-a'), ['crew', 'relink', 'shop-a']);
  assert.deepEqual(actionArgs('archive', 'shop-a'), ['crew', 'archive', 'shop-a']);
});
