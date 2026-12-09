// Reads `claude -p --output-format stream-json` and says how the turn ended. The exit code (1) and the result
// subtype ("success") are the same for every API error, so only the typed fields count, never the message text.
// The shapes were captured from Claude Code 2.1.341: see test/fixtures.
import { isObject } from './config.js';
import type { FailureKind } from './rooms.js';

export type Outcome = { ok: true; text: string } | { ok: false; kind: FailureKind; text: string; resetsAt?: number };

export function turnReader(): { feed(line: string): { sessionId?: string; activity?: string }; outcome(exitCode: number | null): Outcome } {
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
      // A subagent's error does not end the turn.
      if (e.type === 'assistant' && !e.parent_tool_use_id) {
        error = e.error;
        apiError = e.api_error;
        const content = isObject(e.message) && Array.isArray(e.message.content) ? e.message.content : [];
        const tool = content.find((c): c is Record<string, unknown> => isObject(c) && c.type === 'tool_use');
        if (tool) return { activity: String(tool.name) };
      }
      if (e.type === 'result') result = e;
      return {};
    },
    outcome(exitCode) {
      if (result === undefined) return { ok: false, kind: 'error', text: `claude exited (code ${exitCode}) without a result` };
      const errors = Array.isArray(result.errors) ? result.errors.join('; ') : '';
      const text = typeof result.result === 'string' ? result.result : errors || String(result.subtype);
      if (result.is_error !== true) return { ok: true, text };
      const is = (name: string) => apiError === name || result!.api_error === name;
      let kind: FailureKind = 'error';
      if (is('usage_limit_reached') || (rejected && error === 'rate_limit')) kind = 'usage';
      else if (error === 'billing_error' || is('credits_required')) kind = 'credits';
      else if (error === 'authentication_failed' || error === 'oauth_org_not_allowed') kind = 'auth';
      else if (error === 'rate_limit') kind = 'throttled';
      return { ok: false, kind, text, ...(kind === 'usage' && resetsAt !== undefined ? { resetsAt } : {}) };
    },
  };
}
