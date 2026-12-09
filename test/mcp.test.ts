import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addAccount } from '../src/accounts.js';
import { inheritedMcp } from '../src/mcp.js';
import { sandbox } from './sandbox.js';

const write = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

test('another account is handed the MCP servers of the main one, and nothing else', () => {
  const s = sandbox();
  try {
    addAccount('main', { current: true }, s.env);
    addAccount('backup', {}, s.env);
    const servers = { tracker: { type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'secret' } }, shared: { command: 'old' } };
    write(join(s.env.HOME!, '.claude.json'), { mcpServers: servers, oauthAccount: { id: 1 }, projects: { '/x': {} } });
    write(join(s.home, 'accounts', 'backup', '.claude.json'), { mcpServers: { shared: { command: 'its own' } } });

    assert.deepEqual(inheritedMcp('main', s.env), []);
    assert.deepEqual(inheritedMcp(undefined, s.env), []);
    const [flag, ...rest] = inheritedMcp('backup', s.env);
    assert.equal(rest.length, 0);
    const file = flag!.replace(/^--mcp-config=/, '');
    // The server the account already has stays its own.
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { mcpServers: { tracker: servers.tracker } });
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);

    // The path goes on the command line, never the secret.
    assert.equal(s.cli('claude', '--account', 'backup').code, 0);
    const args = s.calls().at(-1)!.args;
    assert.ok(args.includes(flag!));
    assert.ok(!args.join(' ').includes('secret'));
  } finally {
    s.done();
  }
});
