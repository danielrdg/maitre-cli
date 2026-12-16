// Stands in for Claude Code in tests and demos. Its output is the replay of what Claude Code 2.1.341 printed
// (test/fixtures). The scenario comes from <CLAUDE_CONFIG_DIR>/fake-mode, or "[fake:<name>]" in the prompt.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
  appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, configDir, room: process.env.MAITRE_CLI_ROOM, role: process.env.MAITRE_CLI_ROLE, secrets, ...extra }) + '\n');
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
const role = process.env.MAITRE_CLI_ROLE;
// How often this role has already been called for this kind of prompt, to play "reject once".
const before = (re) => (read(process.env.FAKE_CLAUDE_LOG ?? '') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.role === role && re.test(c.prompt ?? '')).length;
// A resumed station gets a short prompt, so the scenario is read from the room's first one too.
const first = (read(process.env.FAKE_CLAUDE_LOG ?? '') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((c) => c.room === process.env.MAITRE_CLI_ROOM && c.prompt)?.prompt ?? '';
const mode = accountMode ?? /\[fake:([a-z-]+)\]/.exec(prompt)?.[1] ?? /\[fake:([a-z-]+)\]/.exec(first)?.[1] ?? 'ok';
// How many turns this room has already had, to play "fail once".
const earlier = (read(process.env.FAKE_CLAUDE_LOG ?? '') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.room === process.env.MAITRE_CLI_ROOM && c.prompt).length;
const reviews = before(/work is ready/);
const critiques = before(/Challenge it/);
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : undefined;
const sessionId = resume ?? randomUUID();
// How many turns this session has had, this one included.
const turns = 1 + (read(process.env.FAKE_CLAUDE_LOG ?? '') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.session === sessionId).length;
record({ prompt, session: sessionId });
const git = (...a) => spawnSync('git', a, { stdio: 'ignore' });
const self = join(here, '..', 'bin', 'maitre-cli.js');

if ((mode === 'ask' || mode === 'ask-deps') && !resume && (role ?? 'sous-chef') === 'sous-chef') spawnSync(process.execPath, [self, 'crew', 'ask', mode === 'ask' ? 'Postgres or SQLite?' : 'npm ci is needed in this worktree'], { stdio: 'ignore' });
if (mode === 'report') spawnSync(process.execPath, [self, 'crew', 'report', 'patched the parser, tests pass'], { stdio: 'ignore' });
if (mode === 'dirty' || mode === 'commit' || (mode === 'guard' && role === 'cuisinier')) writeFileSync('work.txt', 'half done\n');
if (mode === 'commit' || (mode === 'guard' && role === 'cuisinier')) {
  git('add', 'work.txt');
  git('commit', '-m', 'work');
}
// The second review: the first cook commits a file, and the answer to the second reviewer changes the work as the mode says.
const answering = role === 'cuisinier' && /second reviewer/.test(prompt);
if (mode.startsWith('codex-') && role === 'cuisinier' && !answering && !/sent the work back/.test(prompt)) {
  writeFileSync('work.txt', 'done\n');
  git('add', 'work.txt');
  if (mode === 'codex-big') {
    writeFileSync('big.txt', 'x'.repeat(1.5 * 1024 * 1024) + '\n');
    git('add', 'big.txt');
  }
  git('commit', '-m', 'work');
}
if (answering && ['codex-fix', 'codex-fix-fail', 'codex-confirm-reject', 'codex-slow-judge', 'codex-dirty'].includes(mode)) {
  writeFileSync('fix.txt', 'fixed\n');
  if (mode !== 'codex-dirty') {
    git('add', 'fix.txt');
    git('commit', '-m', 'fix');
  }
}
// What Claude Code prints when it gives up waiting for the prompt on a busy machine.
if (mode === 'deaf-once' && earlier === 0) {
  process.stderr.write('Warning: no stdin data received in 3s, proceeding without it.\nError: Input must be provided either through stdin or as a prompt argument when using --print\n');
  process.exit(1);
}
if (mode === 'slow') await new Promise((r) => setTimeout(r, 60_000));

// What each station of a brigade says.
let speech;
if (role === 'sous-chef') speech = /objected/.test(prompt) ? 'PLAN v2: do it the other way' : 'PLAN v1: do it';
if (role === 'cuisinier') speech = answering ? (['codex-contest', 'codex-open'].includes(mode) ? 'c1: contested, the input never reaches that code' : 'c1: fixed') : /sent the work back/.test(prompt) ? 'fixed what the pass asked' : 'cooked it';
if (role === 'passe') {
  const review = /work is ready|GUARDS section/.test(prompt);
  // The pass that is asked to confirm the work after the second review refuses it, and refuses what comes back.
  const confirm = /second reviewer/.test(prompt);
  const reject = mode === 'codex-confirm-reject' && (confirm || (review && reviews > 0)) ? true : review ? mode === 'reject-always' || ((mode === 'reject-once' || mode.startsWith('guard')) && reviews === 0) : mode === 'reject-plan' && critiques === 0;
  // What it says will catch the mistake it sent back.
  const named = mode === 'guard-absent' ? 'test/nowhere.test.js' : mode === 'guard' ? 'work.txt' : 'none: the fake writes no code';
  const guards = review && reviews > 0 && mode !== 'guard-forgotten' ? `\nGUARDS\n- the edge case is wrong => ${named}` : '';
  speech = reject ? '1. the edge case is wrong\nHELD BACK\nsecret case\nVERDICT: CHANGES' : `tasted it${guards}\nVERDICT: APPROVED`;
}

const errors = ['usage-limit', 'billing', 'auth', 'throttled', 'overloaded'];
const fixture = errors.includes(mode) ? mode : mode === 'throttled-once' && earlier === 0 ? 'throttled' : 'ok';
for (const line of readFileSync(join(here, 'fixtures', `${fixture}.jsonl`), 'utf8').trim().split('\n')) {
  const e = JSON.parse(line);
  e.session_id = sessionId;
  const info = e.rate_limit_info ?? e.api_error_params?.rate_limit_info;
  if (info) info.resetsAt = Math.floor(Date.now() / 1000) + 3600;
  if (speech && fixture === 'ok' && e.type === 'assistant') e.message.content[0].text = speech;
  if (speech && fixture === 'ok' && e.type === 'result') e.result = speech;
  // Not in the captured fixture, which was trimmed: every turn costs a quarter, and the cost
  // is told since the beginning of the session, as Claude Code does. The tokens are of the turn alone.
  if (e.type === 'result' && fixture === 'ok') Object.assign(e, { total_cost_usd: 0.25 * turns, usage: { input_tokens: 100, output_tokens: 20 } });
  // Tool calls that permissions refused, as the result event lists them.
  if (e.type === 'result' && mode === 'denied') {
    e.permission_denials = [
      { tool_name: 'Bash', tool_input: { command: 'curl https://example.com/1' } },
      { tool_name: 'Bash', tool_input: { command: 'curl https://example.com/2' } },
      { tool_name: 'Bash', tool_input: { command: 'TOKEN=s3cr3t ./deploy-acme.sh --prod' } },
      { tool_name: 'mcp__acme__query', tool_input: {} },
    ];
  }
  process.stdout.write(JSON.stringify(e) + '\n');
}
process.exitCode = fixture === 'ok' ? 0 : 1;
