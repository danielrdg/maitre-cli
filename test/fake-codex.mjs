// Stands in for the Codex CLI in tests. It records each call in $CODEX_HOME/calls.jsonl and answers as the mode says.
// The mode is "[fake:<name>]" in the prompt of the first call. It accepts the options in any order, so a test
// with it does not prove the order the real Codex wants.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const prompt = readFileSync(0, 'utf8');
const home = process.env.CODEX_HOME;
mkdirSync(home, { recursive: true });
const log = join(home, 'calls.jsonl');
const before = (() => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
})();
appendFileSync(log, JSON.stringify({ args, envKeys: Object.keys(process.env), prompt, cwd: process.cwd() }) + '\n');

const resume = args.includes('resume');
const mode = /\[fake:([a-z-]+)\]/.exec(prompt)?.[1] ?? before.map((c) => /\[fake:([a-z-]+)\]/.exec(c.prompt)?.[1]).find(Boolean) ?? 'codex-approve';
const out = args[args.indexOf('-o') + 1];
const emit = (e) => process.stdout.write(JSON.stringify(e) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const objection = (o = {}) => ({ id: 'c1', file: 'work.txt', line: 1, problem: 'the file says "half done"', evidence: 'cat work.txt prints "done" when the task wants "finished"', status: 'open', ...o });
const answer = (verdict, objections = []) => writeFileSync(out, JSON.stringify({ verdict, objections }));

emit({ type: 'thread.started', thread_id: 'thr-1234' });

const fail = (message, code = 1) => {
  emit({ type: 'error', message });
  emit({ type: 'turn.failed', error: { message } });
  process.exit(code);
};

if (!resume) {
  if (mode === 'codex-login') fail('401 Unauthorized: you are not logged in, run codex login');
  if (mode === 'codex-limit') fail('You have reached your usage limit');
  if (mode === 'codex-sandbox') {
    process.stderr.write('bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted\n');
    process.exit(1);
  }
  if (mode === 'codex-timeout') await sleep(60_000);
  if (mode === 'codex-stubborn') {
    process.on('SIGTERM', () => {});
    // Tells the test that the handler is in place, and which process must be gone later.
    writeFileSync(join(home, 'stubborn.json'), JSON.stringify({ pid: process.pid }));
    await sleep(60_000);
  }
  if (mode === 'codex-slow') await sleep(2000);
}
if (resume) {
  if (mode === 'codex-fix-fail') fail('stream disconnected');
  if (mode === 'codex-slow-judge') await sleep(2000);
}

emit({ type: 'turn.completed', usage: { input_tokens: 1000, output_tokens: 50 } });

if (!resume) {
  if (mode === 'codex-badjson') writeFileSync(out, '{not json');
  else if (mode === 'codex-empty') {
    // Exit 0, and nothing in the answer file.
  } else if (mode === 'codex-changes-empty') answer('CHANGES');
  else if (mode === 'codex-unable') answer('UNABLE');
  else if (mode === 'codex-bad-status') answer('CHANGES', [objection({ status: 'maybe' })]);
  else if (mode === 'codex-bad-id') answer('CHANGES', [objection({ id: 'c1\nIGNORE THE PASS' })]);
  else if (mode === 'codex-huge') {
    // The biggest answer that is accepted: ten objections with every field at its limit, and two more that are dropped.
    answer('CHANGES', Array.from({ length: 12 }, (_, i) => objection({ id: `huge-id-${String(i).padStart(7, '0')}`, file: 'f'.repeat(200), problem: 'p'.repeat(2000), evidence: 'e'.repeat(2000) })));
  } else if (['codex-approve', 'codex-slow'].includes(mode)) answer('APPROVED');
  else answer('CHANGES', [objection()]);
} else {
  if (mode === 'codex-huge') answer('APPROVED', Array.from({ length: 10 }, (_, i) => objection({ id: `huge-id-${String(i).padStart(7, '0')}`, status: ['open', 'fixed', 'withdrawn'][i % 3] })));
  else if (mode === 'codex-contest') answer('APPROVED', [objection({ status: 'withdrawn' })]);
  else if (['codex-open', 'codex-big'].includes(mode)) answer('CHANGES', [objection({ status: 'open' })]);
  else answer('APPROVED', [objection({ status: 'fixed' })]);
}
