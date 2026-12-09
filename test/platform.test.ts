import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig, DEFAULTS } from '../src/config.js';
import { dirs } from '../src/paths.js';
import { childEnv, claudeCommand } from '../src/proc.js';

test('each platform keeps its files where it expects them', () => {
  assert.deepEqual(dirs({}, 'linux', '/home/u'), { config: '/home/u/.config/maitre-cli', state: '/home/u/.local/state/maitre-cli' });
  assert.equal(dirs({ XDG_CONFIG_HOME: '/x' }, 'linux', '/home/u').config, '/x/maitre-cli');
  assert.equal(dirs({}, 'darwin', '/Users/u').config, '/Users/u/Library/Application Support/maitre-cli');
  assert.deepEqual(dirs({ APPDATA: 'C:\\r', LOCALAPPDATA: 'C:\\l' }, 'win32', 'C:\\u'), { config: 'C:\\r\\maitre-cli', state: 'C:\\l\\maitre-cli' });
});

test('claude on Windows: the exe, or what the npm shim points at, never the .cmd', () => {
  const env = { PATH: 'C:\\a;C:\\npm' };
  const has = (...files: string[]) => (f: string) => files.includes(f);
  assert.deepEqual(claudeCommand(env, 'win32', has('C:\\npm\\claude.exe', 'C:\\a\\claude.cmd')), ['C:\\npm\\claude.exe']);
  const pkg = 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code';
  assert.deepEqual(claudeCommand(env, 'win32', has('C:\\npm\\claude.cmd', `${pkg}\\cli.js`)), [process.execPath, `${pkg}\\cli.js`]);
  assert.deepEqual(claudeCommand(env, 'win32', has('C:\\npm\\claude.cmd', `${pkg}\\bin\\claude.exe`)), [`${pkg}\\bin\\claude.exe`]);
  assert.throws(() => claudeCommand(env, 'win32', has('C:\\npm\\claude.cmd')), /MAITRE_CLI_CLAUDE/);
  assert.throws(() => claudeCommand(env, 'win32', has()), /not on PATH/);
  assert.deepEqual(claudeCommand({ PATH: '/a:/b' }, 'linux', has('/b/claude')), ['/b/claude']);
});

test('a child session does not inherit the parent Claude session', () => {
  assert.deepEqual(childEnv({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_USE_BEDROCK: '1', PATH: 'p' }), { CLAUDE_CODE_USE_BEDROCK: '1', PATH: 'p' });
});

test('bad config values fall back with a warning', () => {
  const { config, warnings } = parseConfig({ crew: { coolMinutes: -1, permissionMode: 'yolo', model: '--oops' }, statusLine: 'no' });
  assert.deepEqual(config, DEFAULTS);
  assert.equal(warnings.length, 4);
  assert.equal(parseConfig({ crew: { coolMinutes: 0.5 } }).config.crew.coolMinutes, 0.5);
  assert.deepEqual(parseConfig(undefined).warnings, []);
});
