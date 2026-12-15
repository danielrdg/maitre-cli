// Reads `claude -p --output-format stream-json` and says how the turn ended. The exit code (1) and the result
// subtype ("success") are the same for every API error, so only the typed fields count, never the message text.
// The shapes were captured from Claude Code 2.1.341: see test/fixtures.
import { isObject } from './config.js';
import type { FailureKind } from './rooms.js';

// What a turn used, as Claude Code reports it: dollars at API prices, counted from the beginning of the session, and tokens in (cached ones included) and out.
export interface Spent {
  usd: number;
  in: number;
  out: number;
}

// A tool call that permissions refused, as the result event lists it.
export interface Denied {
  tool: string;
  what?: string;
}

export type Outcome = ({ ok: true; text: string } | { ok: false; kind: FailureKind; text: string; resetsAt?: number }) & { spent?: Spent; denied?: Denied[] };

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

function spentOf(result: Record<string, unknown>): Spent | undefined {
  const u = isObject(result.usage) ? result.usage : {};
  const spent = { usd: num(result.total_cost_usd), in: num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens), out: num(u.output_tokens) };
  return spent.usd + spent.in + spent.out > 0 ? spent : undefined;
}

// `permission_denials` may be missing; an item that does not name a tool is no denial.
function deniedOf(result: Record<string, unknown>): Denied[] {
  if (!Array.isArray(result.permission_denials)) return [];
  return result.permission_denials.filter(isObject).flatMap((d) => {
    if (typeof d.tool_name !== 'string') return [];
    const input = isObject(d.tool_input) ? d.tool_input : {};
    const what = [input.command, input.file_path, input.url].find((v) => typeof v === 'string') as string | undefined;
    return [{ tool: d.tool_name, ...(what !== undefined ? { what } : {}) }];
  });
}

// `sub` marks what a subagent said or did.
export interface Seen {
  sessionId?: string;
  activity?: string;
  said?: string;
  tool?: string;
  sub?: boolean;
}

export function turnReader(): { feed(line: string): Seen; outcome(exitCode: number | null): Outcome } {
  let result: Record<string, unknown> | undefined;
  let error: unknown;
  let apiError: unknown;
  let rejected = false;
  let resetsAt: number | undefined;

  return {
    feed(line) {
      let e: unknown;
      try {
        e = JSON.parse(line);
      } catch {
        return {};
      }
      if (!isObject(e)) return {};
      if (e.type === 'system' && e.subtype === 'init' && typeof e.session_id === 'string') return { sessionId: e.session_id };
      if (e.type === 'rate_limit_event' && isObject(e.rate_limit_info)) {
        rejected = e.rate_limit_info.status === 'rejected';
        resetsAt = rejected && typeof e.rate_limit_info.resetsAt === 'number' ? e.rate_limit_info.resetsAt * 1000 : undefined;
      }
      if (e.type === 'assistant') {
        const sub = Boolean(e.parent_tool_use_id);
        // A subagent's error does not end the turn.
        if (!sub) {
          error = e.error;
          apiError = e.api_error;
        }
        const content = (isObject(e.message) && Array.isArray(e.message.content) ? e.message.content : []).filter(isObject);
        const said = content.filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n').trim();
        const use = content.find((c) => c.type === 'tool_use');
        const input = use && isObject(use.input) ? use.input : {};
        const about = [input.file_path, input.pattern, input.command, input.description, input.skill].find((v) => typeof v === 'string');
        return {
          ...(said ? { said } : {}),
          ...(use ? { tool: `${String(use.name)}${about ? ` ${String(about).slice(0, 120)}` : ''}` } : {}),
          ...(use && !sub ? { activity: String(use.name) } : {}),
          ...(sub ? { sub } : {}),
        };
      }
      if (e.type === 'result') result = e;
      return {};
    },
    outcome(exitCode) {
      if (result === undefined) return { ok: false, kind: 'error', text: `claude exited (code ${exitCode}) without a result` };
      const errors = Array.isArray(result.errors) ? result.errors.join('; ') : '';
      const text = typeof result.result === 'string' ? result.result : errors || String(result.subtype);
      const spent = spentOf(result);
      const denied = deniedOf(result);
      const more = { ...(spent ? { spent } : {}), ...(denied.length > 0 ? { denied } : {}) };
      if (result.is_error !== true) return { ok: true, text, ...more };
      const is = (name: string) => apiError === name || result!.api_error === name;
      let kind: FailureKind = 'error';
      if (is('usage_limit_reached') || (rejected && error === 'rate_limit')) kind = 'usage';
      else if (error === 'billing_error' || is('credits_required')) kind = 'credits';
      else if (error === 'authentication_failed' || error === 'oauth_org_not_allowed') kind = 'auth';
      else if (error === 'rate_limit') kind = 'throttled';
      else if (error === 'server_error' || num(result.api_error_status) >= 500) kind = 'server';
      return { ok: false, kind, text, ...(kind === 'usage' && resetsAt !== undefined ? { resetsAt } : {}), ...more };
    },
  };
}
