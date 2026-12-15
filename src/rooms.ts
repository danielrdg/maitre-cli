// The registry: one JSON file per room. `parent` is written by a spawn or an adopt and by nothing else, so
// no session has to remember who its chef is.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Brigade } from './brigade.js';
import { validName } from './names.js';
import { dirs } from './paths.js';
import { readJson, withLock, writeJson } from './store.js';

export { validName };

export type Phase = 'starting' | 'working' | 'asking' | 'reported' | 'napping' | 'failed';
// server: the API answered 5xx or was overloaded. stalled: Claude printed nothing for too long and was stopped.
export type FailureKind = 'usage' | 'credits' | 'auth' | 'throttled' | 'server' | 'stalled' | 'error';

export interface Spend {
  usd: number;
  in: number;
  out: number;
  turns: number;
}

export interface Room {
  room: string;
  // Absent for a chef, a session the user opened.
  parent?: string;
  createdAt: number;
  archivedAt?: number;
  account?: string;
  model?: string;
  // Chef: the pid of the `maitre-cli claude` process holding the session.
  chefPid?: number;
  // Chef: the folder it was opened in.
  cwd?: string;
  // Commis only, from here down.
  repo?: string;
  worktree?: string;
  branch?: string;
  base?: string;
  baseBranch?: string;
  sessionId?: string;
  brief?: string;
  // The message the next turn starts with.
  prompt?: string;
  phase?: Phase;
  supervisor?: { pid: number; beatAt: number };
  claudePid?: number;
  activity?: string;
  question?: string;
  report?: { at: number; text: string };
  failure?: { kind: FailureKind; text: string; resetsAt?: number };
  napReason?: string;
  // Rules for the project's own test commands, found when the commis was started.
  tools?: string[];
  // Rules for the programs its pass may start to try a case of its own. Given to the pass and to no other station.
  runners?: string[];
  // What its turns have cost so far, in all and for each station ("commis" for a single session).
  spend?: Spend & { by: Record<string, Spend> };
  // The dollars each session has reported so far. A resumed session reports its cost since its beginning.
  sessionUsd?: Record<string, number>;
  // How many times in a row a turn was started again after a passing error.
  retries?: number;
  // The report, question or failure its chef was last told about.
  told?: string;
  // Set when the commis is a brigade rather than a single session.
  brigade?: Brigade;
  // The friction signature this commis is trying to fix in maitre-cli itself.
  improve?: string;
  // What the pass approved: the commit, and whether a check is still owed. Cleared when a new turn starts.
  approval?: { head: string; owed: boolean };
}

export function assertName(name: string): string {
  if (!validName(name)) throw new Error(`invalid name "${name}": use letters, digits, ".", "_" and "-"`);
  return name;
}

const roomsDir = (env: NodeJS.ProcessEnv) => join(dirs(env).state, 'rooms');
export const roomFile = (name: string, env: NodeJS.ProcessEnv = process.env): string => join(roomsDir(env), `${assertName(name)}.json`);

export function readRoom(name: string, env: NodeJS.ProcessEnv = process.env): Room | undefined {
  return readJson(roomFile(name, env)) as Room | undefined;
}

export const isOpen = (r: Room | undefined): r is Room => r !== undefined && r.archivedAt === undefined;

export function openRoom(name: string, env: NodeJS.ProcessEnv = process.env): Room {
  const r = readRoom(name, env);
  if (!isOpen(r)) throw new Error(`no open room named ${name}`);
  return r;
}

export function listRooms(env: NodeJS.ProcessEnv = process.env): Room[] {
  let files: string[];
  try {
    files = readdirSync(roomsDir(env));
  } catch {
    return [];
  }
  const rooms: Room[] = [];
  for (const f of files.sort()) {
    if (!f.endsWith('.json')) continue;
    try {
      const r = readJson(join(roomsDir(env), f)) as Room | undefined;
      if (r && typeof r.room === 'string' && validName(r.room)) rooms.push(r);
    } catch {
      process.stderr.write(`maitre-cli: skipping unreadable room file ${join(roomsDir(env), f)}\n`);
    }
  }
  return rooms.sort((a, b) => a.createdAt - b.createdAt);
}

export const openChildren = (chef: string, env: NodeJS.ProcessEnv = process.env): Room[] => listRooms(env).filter((r) => r.parent === chef && isOpen(r));

// Creates or replaces. `check` runs under the same lock, to refuse a name that is taken.
export function createRoom(room: Room, env: NodeJS.ProcessEnv = process.env, check: (old: Room | undefined) => void = () => {}): void {
  const file = roomFile(room.room, env);
  withLock(file, () => {
    check(readJson(file) as Room | undefined);
    writeJson(file, room);
  });
}

// Read, change and write under the lock. A key set to undefined is removed.
export function updateRoom(name: string, change: (r: Room) => Partial<Room>, env: NodeJS.ProcessEnv = process.env): Room {
  const file = roomFile(name, env);
  return withLock(file, () => {
    const old = readJson(file) as Room | undefined;
    if (old === undefined) throw new Error(`no room named ${name}`);
    const next = { ...old, ...change(old) };
    writeJson(file, next);
    return next;
  });
}
