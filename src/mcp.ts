// A second account starts with no MCP servers. The user-scope servers of the main one are handed to it at
// launch, so nothing is written into Claude Code's own files. Logins (OAuth) stay with each account.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { accountDir, getAccount } from './accounts.js';
import { isObject, loadConfig, type Account } from './config.js';
import { dirs } from './paths.js';
import { readJson, writeJson } from './store.js';

function servers(file: string): Record<string, unknown> {
  try {
    const raw = readJson(file);
    return isObject(raw) && isObject(raw.mcpServers) ? raw.mcpServers : {};
  } catch {
    // A file Claude cannot read either is no reason to refuse to start.
    return {};
  }
}

// The arguments to add when claude starts on this account.
export function inheritedMcp(name: string | undefined, env: NodeJS.ProcessEnv): string[] {
  if (name === undefined) return [];
  const config = loadConfig(env);
  const account = getAccount(config, name);
  const main = config.accounts.find((a) => a.current) ?? config.accounts[0]!;
  const file = (a: Account) => join(accountDir(a, env) ?? (env.USERPROFILE || env.HOME || homedir()), '.claude.json');
  if (file(account) === file(main)) return [];
  const own = servers(file(account));
  const extra = Object.entries(servers(file(main))).filter(([n]) => !(n in own));
  if (extra.length === 0) return [];
  // A file, because server definitions can hold tokens and the command line is visible to other processes.
  const out = join(dirs(env).state, 'mcp', `${name}.json`);
  writeJson(out, { mcpServers: Object.fromEntries(extra) }, 0o600);
  // With "=", so that the flag cannot swallow a prompt that follows it.
  return [`--mcp-config=${out}`];
}
