// Shared by the tests of the second review, which are in two files so that each stays under the time limit of a file.
import { readRoom, type Room } from '../src/rooms.js';
import { openChef } from '../src/chef.js';
import { archive, spawnCommis } from '../src/crew.js';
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

// Runs a brigade until its report, then archives it, so that the supervisor ends.
export async function go(s: Sandbox, brief: string, before: (room: string) => void = () => {}): Promise<Room> {
  const r = spawnCommis({ chef: 'app', name: 'job', brief, cwd: s.repo, brigade: true }, s.env, noStart);
  before(r.room);
  const done = supervise(r.room, s.env, { recheckMs: 20 });
  await until(() => ['reported', 'failed', 'asking'].includes(readRoom(r.room, s.env)!.phase!), 'the report');
  const rec = readRoom(r.room, s.env)!;
  archive(r.room, { discard: true }, s.env);
  await done;
  return rec;
}

export const roles = (s: Sandbox) => s.calls().map((c) => c.role);
export const text = (r: Room) => r.report!.text;
export const BASE = ['sous-chef', 'passe', 'cuisinier', 'passe'];
