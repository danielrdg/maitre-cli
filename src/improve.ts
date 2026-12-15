// maitre-cli improving itself: a brigade on its own clone for one group of the friction log.
// Network, gh and the build go through `Run`, the one door tests replace.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { byFrequency, changeFriction, type Group, type Try } from './friction.js';
import { spawnCommis, startSupervisor, type Start } from './crew.js';
import { git } from './git.js';
import { findOnPath } from './proc.js';
import { isOpen, readRoom, updateRoom, type Room } from './rooms.js';

// Where this program runs from: dist/src/improve.js is two folders below the clone.
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export type Result = { ok: boolean; out: string; err: string };
export type Run = (cmd: 'git' | 'gh' | 'build', args: string[], cwd: string) => Result;

const TIMEOUT_MS = 120_000;

export const defaultRun: Run = (cmd, args, cwd) => {
  const gh = process.platform === 'win32' ? ['gh.exe'] : ['gh'];
  const program = cmd === 'git' ? 'git' : cmd === 'gh' ? findOnPath(gh) : process.execPath;
  if (program === undefined) return { ok: false, out: '', err: 'gh is not installed' };
  // No shell: the build is node running the clone's own compiler.
  const argv = cmd === 'build' ? [join(cwd, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', '.'] : args;
  const r = spawnSync(program, argv, { cwd, encoding: 'utf8', windowsHide: true, timeout: cmd === 'build' ? 600_000 : TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? r.error?.message ?? '').trim() };
};

// The clone maitre-cli runs from, or an error that says so.
export function selfClone(root: string = ROOT): string {
  const fail = () => new Error(`${root} is not a git clone with a remote; improve works on the clone maitre-cli runs from`);
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (!top.ok) throw fail();
  let real: string;
  try {
    real = realpathSync.native(root);
    // Inside some other repository, such as a copy installed in node_modules of a project.
    if (realpathSync.native(top.out) !== real) throw fail();
  } catch {
    throw fail();
  }
  if (!git(root, ['remote', 'get-url', 'origin']).ok) throw fail();
  return real;
}

// The brief names the signature and the count, and carries the sample only as a hint. It says that the failure
// happened somewhere else, so nothing of that other work gets copied into this repository.
export function improveBrief(g: Group): string {
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  return [
    'This repository is maitre-cli. The failure below did not happen in it: it happened while maitre-cli ran other work, in other repositories. The sample is a hint about where maitre-cli got in the way.',
    '',
    `Signature: ${g.sig}`,
    `Kind: ${g.kind}. Seen ${g.count} time${g.count === 1 ? '' : 's'} in ${g.rooms.length} room${g.rooms.length === 1 ? '' : 's'}, from ${day(g.first)} to ${day(g.last)}.`,
    `Sample: ${g.sample}`,
    '',
    '1. Confirm the defect in the code first: find what caused it and write a test that fails because of it.',
    '2. If it is not a defect of maitre-cli (an account out of credit, a mistake in the other project, a one-off), change nothing: make no commit, and say why in your report.',
    '3. Otherwise make the smallest fix that makes the test pass, in the style of the code around it.',
    '4. Neither code, tests nor commit messages may contain the sample or the name of any room: use invented text. A commit may cite only the signature and the count.',
    '5. Do not push and do not open a pull request.',
  ].join('\n');
}

const WEEK_MS = 7 * 86_400_000;
const RESERVED_MS = 10 * 60_000;

// A group is tried once, and again only if it happened after the fix was merged.
export function eligible(g: Group, tries: Try[]): boolean {
  const last = tries.filter((t) => t.sig === g.sig).at(-1);
  return last === undefined || (last.mergedAt !== undefined && g.last > last.mergedAt);
}

// The improvement still at work, or one just reserved whose room is not there yet.
export function openImprovement(tries: Try[], env: NodeJS.ProcessEnv, now: number = Date.now()): Try | undefined {
  return tries.find((t) => {
    if (t.state === 'starting' && now - t.at < RESERVED_MS) return true;
    const r = readRoom(t.room, env);
    return isOpen(r) && r.improve === t.sig;
  });
}

// `node_modules/` in .gitignore does not match a symlink, so the link is excluded by hand.
function linkDependencies(clone: string, worktree: string): void {
  symlinkSync(join(clone, 'node_modules'), join(worktree, 'node_modules'), 'junction');
  const exclude = git(worktree, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']);
  if (!exclude.ok) throw new Error(`could not find info/exclude: ${exclude.err}`);
  const text = existsSync(exclude.out) ? readFileSync(exclude.out, 'utf8') : '';
  if (!text.split('\n').includes('/node_modules')) appendFileSync(exclude.out, `${text === '' || text.endsWith('\n') ? '' : '\n'}/node_modules\n`);
}

export interface StartOpts {
  chef: string;
  n?: number;
  clone?: string;
  run?: Run;
  start?: Start;
}

export function startImprovement(o: StartOpts, env: NodeJS.ProcessEnv = process.env): Room {
  const clone = selfClone(o.clone);
  const run = o.run ?? defaultRun;
  if (!existsSync(join(clone, 'node_modules', 'typescript'))) throw new Error(`the clone has no installed dependencies: run npm ci in ${clone}`);
  const fetched = run('git', ['fetch', 'origin', 'main'], clone);
  if (!fetched.ok) throw new Error(`git fetch origin main failed: ${fetched.err}`);
  const room = `${o.chef}-improve`;
  const now = Date.now();
  // The reservation and the choice are one step under the lock, so two chefs cannot start two.
  const { g, mine } = changeFriction(env, (f) => {
    const open = openImprovement(f.tries, env, now);
    if (open) throw new Error(`an improvement is already open (${open.room}); wait for it, then run improve again`);
    const groups = byFrequency(f);
    const g = o.n !== undefined ? groups[o.n - 1] : groups.find((x) => eligible(x, f.tries));
    if (!g) throw new Error(o.n !== undefined ? `no group ${o.n}; there are ${groups.length}` : 'no friction group is left to try');
    if (!eligible(g, f.tries)) throw new Error(`${g.sig} was tried already (${f.tries.filter((t) => t.sig === g.sig).at(-1)?.room}) and has not happened again since it was merged`);
    // Neither the chef, the room nor the folder is in the name: it goes to the remote.
    const mine: Try = { sig: g.sig, room, branch: `maitre-improve/${now.toString(36)}`, at: now, state: 'starting' };
    f.tries.push(mine);
    return { g, mine };
  });
  const unreserve = () => changeFriction(env, (f) => void (f.tries = f.tries.filter((t) => t.branch !== mine.branch)));
  try {
    const r = spawnCommis({ chef: o.chef, name: 'improve', cwd: clone, repo: clone, base: 'origin/main', branch: mine.branch, brigade: true, brief: improveBrief(g) }, env, () => {});
    linkDependencies(clone, r.worktree!);
    updateRoom(room, () => ({ improve: g.sig }), env);
    (o.start ?? startSupervisor)(room, env);
    changeFriction(env, (f) => void (f.tries.find((t) => t.branch === mine.branch)!.state = 'running'));
    return readRoom(room, env)!;
  } catch (err) {
    unreserve();
    throw err;
  }
}
