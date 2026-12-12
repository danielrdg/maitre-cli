import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultShell, ptyEnv, shellFor } from '../src/shell';

test('each system gets a shell that exists there', () => {
  assert.deepEqual(defaultShell({}, 'linux'), { file: '/bin/bash', args: [] });
  assert.deepEqual(defaultShell({ SHELL: '/usr/bin/fish' }, 'linux'), { file: '/usr/bin/fish', args: [] });
  assert.deepEqual(defaultShell({}, 'darwin'), { file: '/bin/zsh', args: ['-l'] });
  assert.deepEqual(defaultShell({ COMSPEC: 'C:\\WINDOWS\\system32\\cmd.exe' }, 'win32'), { file: 'powershell.exe', args: ['-NoLogo'] });
});

test('the settings replace the shell and its arguments on each system', () => {
  assert.deepEqual(shellFor({}, {}, 'linux'), { file: '/bin/bash', args: [] });
  assert.deepEqual(shellFor({}, {}, 'darwin'), { file: '/bin/zsh', args: ['-l'] });
  assert.deepEqual(shellFor({}, {}, 'win32'), { file: 'powershell.exe', args: ['-NoLogo'] });
  assert.deepEqual(shellFor({ shell: 'fish' }, {}, 'linux'), { file: 'fish', args: [] });
  assert.deepEqual(shellFor({ shell: 'fish' }, {}, 'darwin'), { file: 'fish', args: ['-l'] });
  // cmd.exe would not take PowerShell's -NoLogo.
  assert.deepEqual(shellFor({ shell: 'cmd.exe' }, {}, 'win32'), { file: 'cmd.exe', args: [] });
  assert.deepEqual(shellFor({ shellArgs: ['-i'] }, {}, 'darwin'), { file: '/bin/zsh', args: ['-i'] });
  assert.deepEqual(shellFor({ shell: 'pwsh.exe', shellArgs: ['-NoProfile'] }, {}, 'win32'), { file: 'pwsh.exe', args: ['-NoProfile'] });
});

test('a tab does not inherit the Claude session or the room the app was started from', () => {
  assert.deepEqual(ptyEnv({ CLAUDECODE: '1', MAITRE_CLI_ROOM: 'shop', PATH: 'p', GONE: undefined }), { PATH: 'p', TERM_PROGRAM: 'maitre', COLORTERM: 'truecolor' });
  // The launch line is for the app, not for what it starts.
  assert.deepEqual(ptyEnv({ MAITRE_TERMINAL_ARGC: '1', MAITRE_TERMINAL_ARG_0: '-e', PATH: 'p' }), { PATH: 'p', TERM_PROGRAM: 'maitre', COLORTERM: 'truecolor' });
});
