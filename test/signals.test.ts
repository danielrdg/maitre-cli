import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { turnReader } from '../src/signals.js';
import { ROOT } from './sandbox.js';

const run = (name: string) => {
  const reader = turnReader();
  for (const l of readFileSync(join(ROOT, 'test', 'fixtures', `${name}.jsonl`), 'utf8').split('\n')) reader.feed(l);
  return reader.outcome(name === 'ok' ? 0 : 1);
};

test('what Claude Code printed maps to the right outcome', () => {
  assert.deepEqual(run('ok'), { ok: true, text: 'hi there' });
  const kinds = { 'usage-limit': 'usage', billing: 'credits', auth: 'auth', throttled: 'throttled', overloaded: 'server' };
  for (const [name, kind] of Object.entries(kinds)) {
    const o = run(name);
    assert.equal(!o.ok && o.kind, kind, name);
  }
});

test('what the turn cost is read from the result, cached tokens included', () => {
  const r = turnReader();
  r.feed(JSON.stringify({ type: 'result', is_error: false, result: 'ok', total_cost_usd: 0.5, usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 5, output_tokens: 7 } }));
  assert.deepEqual(r.outcome(0), { ok: true, text: 'ok', spent: { usd: 0.5, in: 105, out: 7 } });
});

test('a usage limit carries its reset time', () => {
  const o = run('usage-limit');
  assert.ok(!o.ok && o.resetsAt !== undefined && o.resetsAt > 1e12);
});

test('permission denials are read, and their absence or a bad shape is tolerated', () => {
  const of = (denials: unknown) => {
    const r = turnReader();
    r.feed(JSON.stringify({ type: 'result', is_error: false, result: 'ok', ...(denials === undefined ? {} : { permission_denials: denials }) }));
    return r.outcome(0);
  };
  assert.deepEqual(of([{ tool_name: 'Bash', tool_input: { command: 'curl x' } }, { tool_name: 'Read', tool_input: { file_path: '/a' } }, { tool_name: 'mcp__a__b' }]), {
    ok: true,
    text: 'ok',
    denied: [{ tool: 'Bash', what: 'curl x' }, { tool: 'Read', what: '/a' }, { tool: 'mcp__a__b' }],
  });
  for (const bad of [undefined, null, 'denied', {}, [{ tool_input: {} }, 7, null], []]) assert.deepEqual(of(bad), { ok: true, text: 'ok' });
});

test('error text in a successful answer, a subagent error and no result at all', () => {
  const ok = turnReader();
  ok.feed(JSON.stringify({ type: 'assistant', parent_tool_use_id: 'x', error: 'billing_error', message: { content: [] } }));
  ok.feed(JSON.stringify({ type: 'result', is_error: false, result: "You've hit your 5-hour limit" }));
  assert.equal(ok.outcome(0).ok, true);
  const none = turnReader();
  none.feed('not json');
  const o = none.outcome(137);
  assert.equal(!o.ok && o.kind, 'error');
});
