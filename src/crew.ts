// The brigade. A chef is a session the user opened; a commis is a headless Claude in its own git worktree,
// watched by one detached supervisor process. Depth is one: a commis cannot have a crew.
import { spawn } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeMark, getAccount, marks, pickAccount, priority } from './accounts.js';
import { remind, roleOf, stationOf, talkFile } from './brigade.js';
import { runnerRules, testRules } from './checks.js';
import { loadConfig, type Config } from './config.js';
import { ghPrCheck, git, mustGit, pendingWork, type PrCheck } from './git.js';
import { pickRepo } from './repos.js';
import { dirs } from './paths.js';
import { alive, killTree, onPath } from './proc.js';
import { recall, repoKey, rules } from './rules.js';
import { assertName, createRoom, isOpen, listRooms, openChildren, openRoom, readRoom, roomFile, updateRoom, type Room } from './rooms.js';
import { clean } from './theme.js';

export const BEAT_MS = 5_000;
const STALE_MS = 60_000;
export const MAX_TEXT = 4_000;
// The activity of a commis that waits for one of the crew.maxActive places.
export const QUEUED = 'queued';

export const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'maitre-cli.js');

// How a Claude session should call this program.
export const selfCommand = (env: NodeJS.ProcessEnv = process.env): string =>
  onPath('maitre-cli', env) ? 'maitre-cli' : `"${process.execPath}" "${BIN}"`.replaceAll('\\', '/');

export const logFile = (room: string, env: NodeJS.ProcessEnv = process.env): string => join(dirs(env).state, 'logs', `${assertName(room)}.log`);

// ---- state ----------------------------------------------------------------------------------------------

export type State = 'open' | 'away' | 'starting' | 'working' | 'blocked' | 'reported' | 'napping' | 'failed' | 'ghost' | 'orphan';

export interface Node {
  rec: Room;
  state: State;
  detail: string;
  // When a reported commis may be archived.
  archiveAt?: number;
  // The model its turns run on: for a brigade, the one of the station it is at.
  model?: string;
}

// --model on the spawn names who does the work; the planner and the pass keep theirs.
export function modelOf(r: Room, crew: Config['crew']): string | undefined {
  if (!r.brigade) return r.model;
  if (r.brigade.second?.next) return crew.brigade.secondReview.model ?? 'codex';
  const role = roleOf(r.brigade.stage);
  return role === 'cuisinier' ? (r.model ?? crew.brigade.roles.cuisinier.model) : crew.brigade.roles[role].model;
}

export interface Chef extends Node {
  children: Node[];
}

export interface Tree {
  chefs: Chef[];
  orphans: Node[];
}

// A pid alone can be reused by another program, so the heartbeat has to be fresh too.
export const supervised = (r: Room, now: number = Date.now()): boolean => r.supervisor !== undefined && now - r.supervisor.beatAt < STALE_MS && alive(r.supervisor.pid);

export function classify(rec: Room, o: { now: number; coolMs: number; parentOpen: boolean; running?: boolean }): Omit<Node, 'rec'> {
  if (rec.parent === undefined) return alive(rec.chefPid) ? { state: 'open', detail: 'open' } : { state: 'away', detail: 'session closed' };
  if (!o.parentOpen) return { state: 'orphan', detail: `its chef ${rec.parent} is gone` };
  if (rec.phase === 'asking') return { state: 'blocked', detail: `asks: ${clean(rec.question ?? '')}` };
  if (rec.phase === 'failed') return { state: 'failed', detail: `failed (${rec.failure?.kind}): ${clean(rec.failure?.text ?? '')}` };
  if (!(o.running ?? supervised(rec, o.now))) return { state: 'ghost', detail: 'its supervisor is not running' };
  if (rec.phase === 'reported') {
    const archiveAt = (rec.report?.at ?? o.now) + o.coolMs;
    return { state: 'reported', detail: 'reported', archiveAt };
  }
  if (rec.phase === 'napping') return { state: 'napping', detail: `napping: ${rec.napReason}` };
  if (rec.phase === 'starting' && rec.activity === QUEUED) return { state: 'starting', detail: 'queued: waits for a free place' };
  if (rec.phase === 'working') {
    const doing = [rec.brigade ? stationOf(rec.brigade) : undefined, rec.activity].filter(Boolean).join(` ${'\u00b7'} `);
    return { state: 'working', detail: doing ? `working (${clean(doing)})` : 'working' };
  }
  return { state: 'starting', detail: 'starting' };
}

export function crewTree(env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): Tree {
  const { crew } = loadConfig(env);
  const coolMs = crew.coolMinutes * 60_000;
  const open = listRooms(env).filter(isOpen);
  const chefNames = new Set(open.filter((r) => r.parent === undefined).map((r) => r.room));
  const node = (rec: Room, parentOpen: boolean): Node => {
    const model = modelOf(rec, crew);
    return { rec, ...classify(rec, { now, coolMs, parentOpen }), ...(model !== undefined ? { model } : {}) };
  };
  return {
    chefs: open.filter((r) => r.parent === undefined).map((r) => ({ ...node(r, true), children: open.filter((k) => k.parent === r.room).map((k) => node(k, true)) })),
    orphans: open.filter((r) => r.parent !== undefined && !chefNames.has(r.parent)).map((r) => node(r, false)),
  };
}

export const needsYou = (n: Node): boolean => n.state === 'blocked' || n.state === 'failed';

// How many commis that started before this one are running Claude or waiting to. A commis runs when that
// is under crew.maxActive, so the oldest always can and no two decide differently.
export function ahead(room: Room, env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): number {
  const before = (r: Room) => r.createdAt < room.createdAt || (r.createdAt === room.createdAt && r.room < room.room);
  return listRooms(env).filter((r) => r.room !== room.room && isOpen(r) && r.parent !== undefined && (r.phase === 'working' || r.phase === 'starting') && supervised(r, now) && before(r)).length;
}

// ---- news -----------------------------------------------------------------------------------------------

// A key for what a commis has to say right now, which changes when that does.
export function newsKey(r: Room): string | undefined {
  if (r.archivedAt === undefined && r.phase === 'asking' && r.question !== undefined) return `ask:${r.question}`;
  if (r.archivedAt === undefined && r.phase === 'failed' && r.failure) return `fail:${r.failure.kind}:${r.failure.text}`;
  if (r.report && (r.archivedAt !== undefined || r.phase === 'reported' || r.phase === 'napping')) return `report:${r.report.at}`;
  return undefined;
}

// What a commis has for its chef, with that key.
function newsOf(r: Room, self: string): { key: string; line: string } | undefined {
  const key = newsKey(r);
  if (key === undefined) return undefined;
  const short = (s: string) => {
    const t = clean(s);
    return t.length > 400 ? `${t.slice(0, 400)}…` : t;
  };
  if (key.startsWith('ask:')) return { key, line: `${r.room} asks: ${short(r.question!)}\n  reply with: ${self} crew answer ${r.room} "<reply>"` };
  if (key.startsWith('fail:')) return { key, line: `${r.room} failed (${r.failure!.kind}): ${short(r.failure!.text)}\n  see: ${self} crew doctor` };
  return { key, line: `${r.room} reported: ${short(r.report!.text)}\n  in full: ${self} crew show ${r.room}` };
}

// What the crew of a chef reported, asked or failed at since the chef was last told. Telling is remembered,
// so each thing is said once. A commis archived meanwhile still counts; one from before this chef opened does not.
export function news(chef: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const me = openRoom(chef, env);
  const lines: string[] = [];
  for (const r of listRooms(env)) {
    if (r.parent !== chef) continue;
    if (r.archivedAt !== undefined && (r.report?.at ?? 0) < me.createdAt) continue;
    const n = newsOf(r, selfCommand(env));
    if (!n || n.key === r.told) continue;
    lines.push(n.line);
    updateRoom(r.room, () => ({ told: n.key }), env);
  }
  return lines;
}

// ---- commands -------------------------------------------------------------------------------------------

// Runs `maitre-cli <args>` on its own, with its output appended to `logPath`. Returns the pid.
export function detach(args: string[], logPath: string, env: NodeJS.ProcessEnv = process.env): number | undefined {
  mkdirSync(dirname(logPath), { recursive: true });
  const fd = openSync(logPath, 'a');
  try {
    const child = spawn(process.execPath, [BIN, ...args], { cwd: dirs(env).state, env, detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
    child.unref();
    return child.pid;
  } finally {
    closeSync(fd);
  }
}

export function startSupervisor(room: string, env: NodeJS.ProcessEnv = process.env): void {
  const pid = detach(['_supervise', room], logFile(room, env), env);
  if (pid !== undefined) updateRoom(room, () => ({ supervisor: { pid, beatAt: Date.now() } }), env);
}

export type Start = typeof startSupervisor;

export function commisBrief(r: { room: string; parent: string; branch: string }, task: string, self: string, brigade = false, mistakes: string[] = []): string {
  return [
    `You are ${r.room}, a commis of the chef session "${r.parent}". You work alone in this git worktree, on branch ${r.branch}.`,
    'Nobody is watching this session and nobody can answer a prompt while you run.',
    `- If you need a decision from the user, run \`${self} crew ask "<question>"\` and end your turn. The answer arrives as your next message.`,
    brigade
      ? '- You are one station of a brigade working on this task in turns. Your role instructions say what to hand over; do not run crew report.'
      : `- When you are done, run \`${self} crew report "<what you did, what is left>"\` once.`,
    '- Commit your work. Do not push or open a pull request unless the task asks for it.',
    ...(mistakes.length > 0 ? ['', 'Mistakes made before in this repository. Do not repeat them, and leave the checks that catch them in place:', ...mistakes] : []),
    '',
    'Task:',
    task,
  ].join('\n');
}

export interface SpawnOpts {
  chef: string;
  name: string;
  brief: string;
  cwd: string;
  // A repository name or path; needed when cwd is a folder that holds several.
  repo?: string;
  model?: string;
  account?: string;
  // Plan, cook and review as separate sessions instead of one.
  brigade?: boolean;
  // Start from this revision (say origin/main) instead of the checkout's HEAD, and on a branch of this exact name.
  base?: string;
  branch?: string;
}

export function spawnCommis(o: SpawnOpts, env: NodeJS.ProcessEnv = process.env, start: Start = startSupervisor): Room {
  const chef = openRoom(o.chef, env);
  if (chef.parent !== undefined) throw new Error(`${chef.room} is itself a commis of ${chef.parent}; only a session you opened can have a crew`);
  const room = assertName(`${chef.room}-${o.name}`);
  if (isOpen(readRoom(room, env))) throw new Error(`${room} is already open`);
  const config = loadConfig(env);
  // An account the user names is their decision, even a marked one.
  const account = o.account !== undefined ? getAccount(config, o.account).name : pickAccount(config, marks(env))?.name;
  const dir = pickRepo({ root: chef.cwd ?? o.cwd, cwd: o.cwd, ...(o.repo !== undefined ? { wanted: o.repo } : {}) });
  const top = git(dir, ['rev-parse', '--show-toplevel']);
  if (!top.ok) throw new Error(`${dir} is not inside a git repository`);
  const base = mustGit(top.out, ['rev-parse', o.base !== undefined ? `${o.base}^{commit}` : 'HEAD']);
  // A commis started from a named revision did not branch off what the checkout holds.
  const head = o.base !== undefined ? 'HEAD' : mustGit(top.out, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const taken = (b: string) => git(top.out, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]).ok;
  // An archived commis leaves its branch behind; a new one with the same name gets the next free branch.
  let branch = o.branch ?? `crew/${room}`;
  if (o.branch !== undefined && taken(branch)) throw new Error(`branch ${branch} already exists`);
  for (let i = 2; o.branch === undefined && taken(branch); i++) branch = `crew/${room}-${i}`;
  const worktree = join(dirs(env).state, 'worktrees', room);
  const brief = commisBrief({ room, parent: chef.room, branch }, o.brief, selfCommand(env), o.brigade, recall(rules(repoKey(top.out), env)));
  const model = o.model ?? config.crew.model;
  const tools = config.crew.detectTests ? testRules(top.out) : [];
  const runners = o.brigade && config.crew.detectRunners ? runnerRules(top.out) : [];
  const rec: Room = {
    room,
    parent: chef.room,
    createdAt: Date.now(),
    repo: top.out,
    worktree,
    branch,
    base,
    ...(head !== 'HEAD' ? { baseBranch: head } : {}),
    brief,
    prompt: brief,
    phase: 'starting',
    ...(model !== undefined ? { model } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(runners.length > 0 ? { runners } : {}),
    ...(o.brigade ? { brigade: { stage: 'plan' as const, round: 0, sessions: {} } } : {}),
  };
  mkdirSync(dirname(worktree), { recursive: true });
  mustGit(top.out, ['worktree', 'add', '-b', branch, worktree, base]);
  createRoom(rec, env, (old) => {
    if (isOpen(old)) throw new Error(`${room} is already open`);
  });
  start(room, env);
  return rec;
}

function commisOf(name: string, env: NodeJS.ProcessEnv): Room {
  const r = openRoom(name, env);
  if (r.parent === undefined) throw new Error(`${name} is not a commis`);
  return r;
}

export function report(room: string, text: string, env: NodeJS.ProcessEnv = process.env): Room {
  commisOf(room, env);
  return updateRoom(room, () => ({ report: { at: Date.now(), text: text.slice(0, MAX_TEXT) } }), env);
}

export function ask(room: string, question: string, env: NodeJS.ProcessEnv = process.env): Room {
  commisOf(room, env);
  return updateRoom(room, () => ({ question: question.slice(0, MAX_TEXT) }), env);
}

// A room stays on the account it was born on. Resuming it there while that account is out would only fail.
function assertAccountUsable(r: Room, env: NodeJS.ProcessEnv): void {
  if (r.account === undefined) return;
  const out = marks(env);
  const mark = out[r.account];
  if (!mark) return;
  const other = priority(loadConfig(env)).find((a) => a.name !== r.account && !out[a.name]);
  const hint = other ? `move it with: maitre-cli crew relink ${r.room} --account ${other.name}` : 'no other account is free';
  throw new Error(`${r.room} is on account ${r.account}, which is ${describeMark(mark)}; ${hint}`);
}

function assertClaudeStopped(r: Room): void {
  if (alive(r.claudePid) && !supervised(r)) throw new Error(`the Claude of ${r.room} (pid ${r.claudePid}) is still running without a supervisor; stop it first`);
}

// Starts a new turn with a message from the user: the answer to a question, or a follow-up.
export function answer(room: string, text: string, env: NodeJS.ProcessEnv = process.env, start: Start = startSupervisor): void {
  const r = commisOf(room, env);
  if (supervised(r) && (r.phase === 'working' || r.phase === 'starting')) throw new Error(`${room} is still working; wait for it to finish`);
  assertClaudeStopped(r);
  assertAccountUsable(r, env);
  if (supervised(r)) killTree(r.supervisor!.pid);
  // Without a session to resume, the answer has to travel with the task.
  // A follow-up to a finished brigade goes to the cuisinier, and through the pass again.
  const follow = r.brigade !== undefined && (r.phase === 'reported' || r.phase === 'napping');
  const sessionId = follow ? r.brigade!.sessions.cuisinier : r.sessionId;
  const prompt = sessionId ? text : `${r.brief}\n\nFrom the user: ${text}`;
  const brigade = follow ? { brigade: { ...r.brigade!, stage: 'cook' as const, round: 0 } } : {};
  updateRoom(room, () => ({ prompt, sessionId, ...brigade, phase: 'starting', question: undefined, report: undefined, failure: undefined, napReason: undefined, supervisor: undefined, retries: undefined, activity: undefined, approval: undefined }), env);
  start(room, env);
}

// A session cannot follow the commis to another account: the new one gets the task again, plus the last thing
// the user said if that was not the task itself.
export function movedPrompt(r: Room): string {
  const task = r.brief ?? '';
  const last = r.prompt && r.prompt !== task ? (r.prompt.startsWith(task) ? r.prompt.slice(task.length) : r.prompt).trim() : '';
  const plan = r.brigade?.plan && !last.includes(r.brigade.plan) ? `\n\nThe plan:\n${r.brigade.plan}` : '';
  // The pass that starts over has lost the cases it wrote; nobody else is given them.
  const cases = r.brigade && roleOf(r.brigade.stage) === 'passe' ? remind(r.brigade).trimEnd() : '';
  return `${task}${plan}\n\nAn earlier session already worked on this task in this worktree. Check git status and git log, then continue.${last ? `\n\nThe last message it was given:\n${last}` : ''}${cases ? `\n\n${cases}` : ''}`;
}

// Brings back a commis whose supervisor died or whose turn failed. It stays on its account unless the user
// names another; Claude cannot resume a session across accounts, so that starts a new one in the same worktree.
export function relink(room: string, o: { account?: string } = {}, env: NodeJS.ProcessEnv = process.env, start: Start = startSupervisor): string {
  const r = commisOf(room, env);
  if (o.account !== undefined) getAccount(loadConfig(env), o.account);
  const moving = o.account !== undefined && o.account !== r.account;
  if (supervised(r) && !moving) return `${room} is already running`;
  if (r.phase === 'asking' && !moving) throw new Error(`${room} is waiting for your answer: maitre-cli crew answer ${room} "<text>"`);
  assertClaudeStopped(r);
  if (supervised(r)) {
    if (r.phase === 'working' || r.phase === 'starting') throw new Error(`${room} is still working; wait for it to finish`);
    killTree(r.supervisor!.pid);
  }
  const done = !moving && (r.phase === 'reported' || r.phase === 'napping');
  // A finished commis only needs its supervisor back; anything else runs Claude again.
  if (!done && !moving) assertAccountUsable(r, env);
  const prompt = moving
    ? movedPrompt(r)
    : r.sessionId
      ? 'Your session was interrupted. Check where you were and finish the task.'
      : (r.prompt ?? r.brief);
  updateRoom(
    room,
    () => ({
      supervisor: undefined,
      claudePid: undefined,
      ...(done ? {} : { prompt, phase: 'starting', failure: undefined, question: undefined, report: undefined, napReason: undefined, retries: undefined, activity: undefined }),
      ...(moving ? { account: o.account, sessionId: undefined, ...(r.brigade ? { brigade: { ...r.brigade, sessions: {} } } : {}) } : {}),
    }),
    env,
  );
  start(room, env);
  return moving ? `${room} restarted on account ${o.account}` : `${room} restarted`;
}

export function adopt(room: string, chef: string, env: NodeJS.ProcessEnv = process.env): string {
  const rec = openRoom(room, env);
  const to = openRoom(chef, env);
  if (room === chef) throw new Error('a room cannot be its own chef');
  if (to.parent !== undefined) throw new Error(`${chef} is itself a commis`);
  if (rec.parent === undefined) throw new Error(`${room} is a session you opened; only a commis can be adopted`);
  updateRoom(rec.room, () => ({ parent: chef }), env);
  return `${room} now belongs to ${chef}`;
}

export function archive(room: string, o: { discard?: boolean; prCheck?: PrCheck } = {}, env: NodeJS.ProcessEnv = process.env): string {
  const r = openRoom(room, env);
  if (r.parent === undefined) {
    const kids = openChildren(room, env);
    if (kids.length > 0) throw new Error(`${room} still has an open crew (${kids.map((k) => k.room).join(', ')}); archive them first`);
    if (alive(r.chefPid)) throw new Error(`${room} is open in a terminal; quit that Claude session first`);
    updateRoom(room, () => ({ archivedAt: Date.now() }), env);
    return `archived ${room}`;
  }
  if (!o.discard) {
    if (supervised(r) && (r.phase === 'working' || r.phase === 'starting')) throw new Error(`${room} is still working`);
    assertClaudeStopped(r);
    const pending = pendingWork(r, o.prCheck ?? ghPrCheck);
    if (pending) throw new Error(`${room} has pending work: ${pending} (--discard removes the worktree anyway)`);
  }
  if (r.supervisor && r.supervisor.pid !== process.pid && supervised(r)) killTree(r.supervisor.pid);
  if (o.discard && r.claudePid !== undefined) killTree(r.claudePid);
  // Asked while the worktree is still there. After --discard the branch may be all that is left of the work.
  const spare = !o.discard && !loadConfig(env).crew.keepBranches && spareBranch(r);
  removeWorktree(r, o.discard === true);
  const removed = spare && git(r.repo!, ['branch', '-D', r.branch!]).ok;
  updateRoom(room, () => ({ archivedAt: Date.now(), supervisor: undefined, claudePid: undefined }), env);
  return `archived ${room}${r.branch ? (removed ? ` (branch ${r.branch} removed: its commits are all somewhere else too)` : ` (branch ${r.branch} kept)`) : ''}`;
}

// Whether the branch holds no commit of its own: each is in the commit or the branch it started from, or on a remote.
function spareBranch(r: Room): boolean {
  if (!r.repo || !r.branch || !r.base) return false;
  const merged = r.baseBranch && git(r.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${r.baseBranch}`]).ok ? [`refs/heads/${r.baseBranch}`] : [];
  const own = git(r.repo, ['rev-list', '--count', `refs/heads/${r.branch}`, '--not', r.base, ...merged, '--remotes']);
  return own.ok && own.out === '0';
}

const DAY_MS = 86_400_000;

// Forgets rooms archived more than `days` ago: the record, the talk and the log. Branches are not touched.
// Also removes temporary files a writer that died left among the records.
export function prune(env: NodeJS.ProcessEnv = process.env, days: number = loadConfig(env).crew.keepDays, now: number = Date.now()): string[] {
  const gone: string[] = [];
  if (days > 0) {
    for (const r of listRooms(env)) {
      if (r.archivedAt === undefined || now - r.archivedAt < days * DAY_MS) continue;
      for (const f of [roomFile(r.room, env), talkFile(r.room, env), logFile(r.room, env)]) rmSync(f, { force: true });
      gone.push(r.room);
    }
  }
  const rooms = dirname(roomFile('x', env));
  let files: string[] = [];
  try {
    files = readdirSync(rooms);
  } catch {
    // No rooms yet.
  }
  for (const f of files) {
    try {
      if (f.endsWith('.tmp') && now - statSync(join(rooms, f)).mtimeMs > DAY_MS) rmSync(join(rooms, f), { force: true });
    } catch {
      // Gone meanwhile.
    }
  }
  return gone;
}

function removeWorktree(r: Room, force: boolean): void {
  if (!r.repo || !r.worktree) return;
  // An improvement's node_modules is a link to the clone's. On Windows git leaves the folder behind because of it.
  const link = join(r.worktree, 'node_modules');
  if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(link);
  const done = git(r.repo, ['worktree', 'remove', ...(force ? ['--force'] : []), r.worktree]);
  if (done.ok) return;
  if (!force && !/is not a working tree|No such file/i.test(done.err)) throw new Error(`could not remove the worktree: ${done.err}`);
  rmSync(r.worktree, { recursive: true, force: true });
  git(r.repo, ['worktree', 'prune']);
}

// ---- doctor ---------------------------------------------------------------------------------------------

export interface Finding {
  room: string;
  kind: 'ok' | 'ghost' | 'orphan' | 'failed';
  detail: string;
  fix?: string;
}

export function diagnose(tree: Tree): { chef: string; findings: Finding[] }[] {
  const of = (n: Node): Finding => {
    const room = n.rec.room;
    if (n.state === 'ghost') return { room, kind: 'ghost', detail: `ghost: ${n.detail}`, fix: `maitre-cli crew relink ${room}` };
    if (n.state === 'orphan') {
      const to = tree.chefs[0]?.rec.room ?? '<chef>';
      return { room, kind: 'orphan', detail: `orphan: ${n.detail}`, fix: `maitre-cli crew adopt ${room} --into ${to}` };
    }
    if (n.state === 'failed') {
      const kind = n.rec.failure?.kind;
      const fix =
        kind === 'auth'
          ? `maitre-cli account login ${n.rec.account ?? '<name>'}, then maitre-cli crew relink ${room}`
          : kind === 'usage' || kind === 'credits'
            ? `maitre-cli crew relink ${room} --account <other>, or relink after the account recovers`
            : `maitre-cli crew relink ${room}`;
      return { room, kind: 'failed', detail: n.detail, fix };
    }
    return { room, kind: 'ok', detail: n.detail };
  };
  const groups = tree.chefs.filter((c) => c.children.length > 0).map((c) => ({ chef: c.rec.room, findings: c.children.map(of) }));
  if (tree.orphans.length > 0) groups.push({ chef: '(no chef)', findings: tree.orphans.map(of) });
  return groups;
}
