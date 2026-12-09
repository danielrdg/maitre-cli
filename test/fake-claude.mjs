// Stands in for Claude Code in tests and demos. Its output is the replay of what Claude Code 2.1.341 printed
// (test/fixtures). The scenario comes from <CLAUDE_CONFIG_DIR>/fake-mode, or "[fake:<name>]" in the prompt.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const configDir = process.env.CLAUDE_CONFIG_DIR ?? null;
const read = (f) => {
  try {
    return readFileSync(f, 'utf8').trim();
  } catch {
    return undefined;
  }
};
const accountMode = configDir ? read(join(configDir, 'fake-mode')) : undefined;
const record = (extra) => {
  if (!process.env.FAKE_CLAUDE_LOG) return;
  const secrets = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'].filter((k) => process.env[k]);
  appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, configDir, room: process.env.MAITRE_CLI_ROOM, secrets, ...extra }) + '\n');
};

if (args[0] === 'auth') {
  record({});
  if (args[1] === 'status') {
    const loggedIn = accountMode !== 'logged-out';
    console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? 'claude.ai' : 'none' }));
    process.exit(loggedIn ? 0 : 1);
  }
  process.exit(0);
}

if (!args.includes('-p')) {
  record({ interactive: true });
  // Keeps a pretend session open for demos.
  await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CLAUDE_HOLD_MS ?? 0)));
  process.exit(0);
}

const prompt = readFileSync(0, 'utf8');
record({ prompt });
const mode = accountMode ?? /\[fake:([a-z-]+)\]/.exec(prompt)?.[1] ?? 'ok';
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : undefined;
const sessionId = resume ?? '11111111-1111-4111-8111-111111111111';
const git = (...a) => spawnSync('git', a, { stdio: 'ignore' });
const self = join(here, '..', 'bin', 'maitre-cli.js');

if (mode === 'ask' && !resume) spawnSync(process.execPath, [self, 'crew', 'ask', 'Postgres or SQLite?'], { stdio: 'ignore' });
if (mode === 'report') spawnSync(process.execPath, [self, 'crew', 'report', 'patched the parser, tests pass'], { stdio: 'ignore' });
if (mode === 'dirty' || mode === 'commit') writeFileSync('work.txt', 'half done\n');
if (mode === 'commit') {
  git('add', 'work.txt');
  git('commit', '-m', 'work');
}
if (mode === 'slow') await new Promise((r) => setTimeout(r, 60_000));

const errors = ['usage-limit', 'billing', 'auth', 'throttled', 'overloaded'];
const fixture = errors.includes(mode) ? mode : 'ok';
for (const line of readFileSync(join(here, 'fixtures', `${fixture}.jsonl`), 'utf8').trim().split('\n')) {
  const e = JSON.parse(line);
  e.session_id = sessionId;
  const info = e.rate_limit_info ?? e.api_error_params?.rate_limit_info;
  if (info) info.resetsAt = Math.floor(Date.now() / 1000) + 3600;
  process.stdout.write(JSON.stringify(e) + '\n');
}
process.exitCode = fixture === 'ok' ? 0 : 1;
