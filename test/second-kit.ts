// Shared by the tests of the second review, which are in two files so that each stays under the time limit of a file.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Second } from '../src/brigade.js';
import { openChef } from '../src/chef.js';
import { archive, spawnCommis } from '../src/crew.js';
import { readRoom, updateRoom, type Room } from '../src/rooms.js';
import { repoKey } from '../src/rules.js';
import { supervise } from '../src/supervisor.js';
import { sandbox, until, type Sandbox } from './sandbox.js';

export const noStart = () => {};

export function setup(second: Record<string, unknown> | false = {}, brigade: Record<string, unknown> = {}): Sandbox {
  const s = sandbox();
  const list = (extra: Record<string, unknown>) => ({ enabled: true, repos: [repoKey(s.repo)], ...extra });
  s.config({ crew: { coolMinutes: 60, brigade: { ...(second === false ? {} : { secondReview: list(second) }), ...brigade } } });
  openChef('app', s.env);
  return s;
}

// Supervises a room until its report, then archives it, so that the supervisor ends.
export async function finish(s: Sandbox, room: string): Promise<Room> {
  const done = supervise(room, s.env, { recheckMs: 20 });
  await until(() => ['reported', 'failed', 'asking'].includes(readRoom(room, s.env)!.phase!), 'the report');
  const rec = readRoom(room, s.env)!;
  archive(room, { discard: true }, s.env);
  await done;
  return rec;
}

// The whole brigade, four Claude turns before the review begins.
export async function go(s: Sandbox, brief: string, before: (room: string) => void = () => {}): Promise<Room> {
  const r = spawnCommis({ chef: 'app', name: 'job', brief, cwd: s.repo, brigade: true }, s.env, noStart);
  before(r.room);
  return finish(s, r.room);
}

// A room as the record holds it right after the pass approved: committed work, and the review about to make its next
// call. It is the state a supervisor that restarts finds, and it costs no Claude turn.
export function plant(s: Sandbox, brief: string, second: Partial<Second> = {}, files: Record<string, string> = { 'work.txt': 'done\n' }): Room {
  const r = spawnCommis({ chef: 'app', name: 'job', brief, cwd: s.repo, brigade: true }, s.env, noStart);
  const g = (...a: string[]) => {
    const x = spawnSync('git', a, { cwd: r.worktree, env: s.env, encoding: 'utf8' });
    if (x.status !== 0) throw new Error(`git ${a.join(' ')}: ${x.stderr}`);
    return x.stdout.trim();
  };
  for (const [f, c] of Object.entries(files)) {
    writeFileSync(join(r.worktree!, f), c);
    g('add', f);
  }
  g('commit', '-q', '-m', 'work');
  const base: Second = { next: 'ask', calls: 0, objections: [], head: g('rev-parse', 'HEAD'), status: '', passed: 'Approved at the pass after 1 review.\n\ntasted it', owed: false };
  updateRoom(r.room, () => ({ brigade: { stage: 'review', round: 0, plan: 'PLAN v1: do it', sessions: {}, second: { ...base, ...second } } }), s.env);
  return r;
}

export const roles = (s: Sandbox) => s.calls().map((c) => c.role);
export const text = (r: Room) => r.report!.text;
export const BASE = ['sous-chef', 'passe', 'cuisinier', 'passe'];
