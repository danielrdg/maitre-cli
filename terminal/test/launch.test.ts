import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchFromEnv, parseLaunch } from '../src/launch';

test('the arguments come back from the environment, and a bad count gives none', () => {
  assert.deepEqual(launchFromEnv({ MAITRE_TERMINAL_ARGC: '2', MAITRE_TERMINAL_ARG_0: '-e', MAITRE_TERMINAL_ARG_1: 'ls' }), ['-e', 'ls']);
  for (const bad of [undefined, '0', '-1', 'x', '1001', '1.5']) assert.deepEqual(launchFromEnv({ MAITRE_TERMINAL_ARGC: bad }), []);
});

test('the working directory, in the forms programs use, on every system; the last one wins', () => {
  for (const dir of ['/home/u/my proj', '/Users/u/x', 'C:\\Users\\x', 'D:\\a b']) {
    assert.deepEqual(parseLaunch(['--working-directory', dir]), { cwd: dir, warnings: [] });
    assert.equal(parseLaunch([`--working-directory=${dir}`]).cwd, dir);
    assert.equal(parseLaunch(['--directory', dir]).cwd, dir);
  }
  assert.equal(parseLaunch(['--working-directory', '/a', '--working-directory', '/b']).cwd, '/b');
});

test('-e and -- take the rest of the line as the command, untouched', () => {
  assert.deepEqual(parseLaunch(['--working-directory', '/w', '-e', 'sh', '-c', 'x --working-directory y']), { cwd: '/w', command: ['sh', '-c', 'x --working-directory y'], warnings: [] });
  assert.deepEqual(parseLaunch(['--', 'vim', '-e', 'a b']).command, ['vim', '-e', 'a b']);
  assert.deepEqual(parseLaunch(['htop']).command, ['htop']);
  assert.deepEqual(parseLaunch(['-T', 'My title', '-e', 'top']), { title: 'My title', command: ['top'], warnings: [] });
});

test('a missing command or value, and an unknown option, warn instead of failing', () => {
  assert.equal(parseLaunch(['-e']).command, undefined);
  assert.equal(parseLaunch(['-e']).warnings.length, 1);
  assert.equal(parseLaunch(['--working-directory']).warnings.length, 1);
  const odd = parseLaunch(['--frobnicate', '--working-directory', '/w']);
  assert.equal(odd.cwd, '/w');
  assert.match(odd.warnings[0]!, /unknown option --frobnicate/);
});
