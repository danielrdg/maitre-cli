// A throwaway state directory with a chef and four commis in it.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoom, type Room } from '../../src/rooms.js';

export function crew(now: number = Date.now()) {
  const home = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  const env: NodeJS.ProcessEnv = { MAITRE_CLI_HOME: home };
  // This process stands in for the chef's session and for the supervisors.
  const supervisor = { pid: process.pid, beatAt: now };
  const add = (room: string, more: Partial<Room>) => createRoom({ room, parent: 'shop', createdAt: now, repo: '/code/shop', branch: `crew/${room}`, supervisor, ...more }, env);
  createRoom({ room: 'shop', createdAt: now - 1, chefPid: process.pid, cwd: '/code/shop' }, env);
  add('shop-ask', { phase: 'asking', question: '\x1b[31m<img src=x onerror=alert(1)>' });
  add('shop-fail', { phase: 'failed', failure: { kind: 'error', text: 'it broke' } });
  add('shop-done', { phase: 'reported', report: { at: now, text: 'done\n  and tested' } });
  const usd = { usd: 1.23, in: 1, out: 1, turns: 1 };
  add('shop-work', { phase: 'working', brigade: { stage: 'review', round: 0, sessions: {} }, spend: { ...usd, by: { passe: usd } } });
  return { env, add, done: () => rmSync(home, { recursive: true, force: true }) };
}
