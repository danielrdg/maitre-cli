import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultShell } from '../src/shell';

test('each system gets a shell that exists there', () => {
  assert.deepEqual(defaultShell({ SHELL: '/usr/bin/fish' }, 'linux'), { file: '/usr/bin/fish', args: [] });
  assert.deepEqual(defaultShell({}, 'linux'), { file: '/bin/bash', args: [] });
  assert.deepEqual(defaultShell({}, 'darwin'), { file: '/bin/zsh', args: ['-l'] });
  assert.deepEqual(defaultShell({ COMSPEC: 'C:\\Windows\\System32\\cmd.exe' }, 'win32'), { file: 'powershell.exe', args: ['-NoLogo'] });
});
