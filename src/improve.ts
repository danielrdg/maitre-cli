// maitre-cli improving itself: a brigade on its own clone for one group of the friction log.
// Network, gh and the build go through `Run`, the one door tests replace.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { byFrequency, changeFriction, frictionOf, publicSig, type Friction, type Group, type Try } from './friction.js';
import { archive, spawnCommis, startSupervisor, type Start } from './crew.js';
import { isObject, loadConfig } from './config.js';
import { earlyGates, mergeGates, type Check } from './gates.js';
import { git } from './git.js';
import { findOnPath } from './proc.js';
import { isOpen, readRoom, updateRoom, type Room } from './rooms.js';
import { repoKey } from './rules.js';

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
    `4. Neither code, tests nor commit messages may contain the sample or the name of any room: use invented text. A commit may cite only \`${publicSig(g.sig)}\` and the count.`,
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

// The group automatic mode would work on now, if any: it is on, nothing is open, fewer than improve.weekly
// improvements started in seven days (manual ones count too), and a group untried has reached improve.threshold.
function dueGroup(f: Friction, env: NodeJS.ProcessEnv, now: number): Group | undefined {
  const { improve } = loadConfig(env, () => {});
  if (!improve.auto || openImprovement(f.tries, env, now) || f.tries.filter((t) => now - t.at < WEEK_MS).length >= improve.weekly) return undefined;
  return byFrequency(f).find((g) => g.count >= improve.threshold && eligible(g, f.tries));
}

export const autoPick = (env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): Group | undefined => dueGroup(frictionOf(env), env, now);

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
  // Started by a chef session on its own: improve.auto, the threshold and the weekly limit apply.
  auto?: boolean;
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
    // Checked again here: another session may have started one since the chef looked.
    const g = o.auto ? dueGroup(f, env, now) : o.n !== undefined ? groups[o.n - 1] : groups.find((x) => eligible(x, f.tries));
    if (!g) throw new Error(o.auto ? 'no improvement is due' : o.n !== undefined ? `no group ${o.n}; there are ${groups.length}` : 'no friction group is left to try');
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
    // A room left open would block the next improvement. Only the one made for this branch is removed.
    try {
      if (readRoom(room, env)?.branch === mine.branch) archive(room, { discard: true }, env);
    } catch {
      // The first error is the one to tell.
    }
    throw err;
  }
}

// ---- ship -----------------------------------------------------------------------------------------------

export interface ShipOpts {
  clone?: string;
  run?: Run;
  // How often CI is looked at, and how long it is waited for.
  pollMs?: number;
  waitMs?: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const json = (r: Result): unknown => {
  try {
    return JSON.parse(r.out);
  } catch {
    return undefined;
  }
};
const sleep = (ms: number) => new Promise((f) => setTimeout(f, ms));

// Heuristic: the pull request goes to a public place, and the friction log came from private work.
// Looks for room names (whole words) and a stretch of the sample in the messages and in the added lines.
function leaks(worktree: string, base: string, head: string, g: Group | undefined, sig: string): string | undefined {
  const messages = git(worktree, ['log', '--format=%B', `${base}..${head}`]);
  const diff = git(worktree, ['diff', '-U0', `${base}..${head}`]);
  if (!messages.ok || !diff.ok) return 'the commits could not be read to look for text of the friction log';
  if (!g) return undefined;
  // The public part of the signature may be cited: the pull request title carries it. Only what goes beyond it counts.
  const text = [messages.out, ...diff.out.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'))].join('\n').toLowerCase().replaceAll(publicSig(sig).toLowerCase(), '');
  for (const name of g.rooms.filter((n) => n.length >= 5)) if (new RegExp(`(?<![\\w-])${escape(name.toLowerCase())}(?![\\w-])`).test(text)) return `the work mentions the room ${name}`;
  const sample = g.sample.toLowerCase();
  for (let i = 0; sample.length >= 24 && i + 24 <= sample.length; i++) if (text.includes(sample.slice(i, i + 24))) return 'the work repeats text of the friction log';
  if (sample.length >= 8 && sample.length < 24 && text.includes(sample)) return 'the work repeats text of the friction log';
  return undefined;
}

const setTry = (env: NodeJS.ProcessEnv, branch: string, edit: Partial<Try>) => changeFriction(env, (f) => void Object.assign(f.tries.find((t) => t.branch === branch) ?? {}, edit));

// After a merge the clone may follow main, but only when that cannot disturb anything.
function afterMerge(clone: string, run: Run): string[] {
  const hint = `cd ${clone} && git pull --ff-only && npm run build`;
  const here = git(clone, ['branch', '--show-current']);
  const clean = git(clone, ['status', '--porcelain']);
  if (here.out !== 'main' || !clean.ok || clean.out !== '') return [`the clone is not on main with a clean tree; to use the fix, run: ${hint}`];
  for (const step of [() => run('git', ['fetch', 'origin', 'main'], clone), () => run('git', ['merge', '--ff-only', 'origin/main'], clone), () => run('build', [], clone)]) {
    const r = step();
    if (!r.ok) return [`updating the clone failed (${r.err.split('\n')[0]}); run: ${hint}`];
  }
  return ['the clone is on the merged main and built'];
}

// The pull request, and its merge when every gate holds. A refusal throws; anything else is told in the lines.
export async function ship(room: string, o: ShipOpts = {}, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const r = readRoom(room, env);
  if (!r?.improve) throw new Error(`${room} is not an improvement started by improve run`);
  const f = frictionOf(env);
  const t = f.tries.filter((x) => x.room === room && x.sig === r.improve).at(-1);
  if (!t) throw new Error(`no improvement was recorded for ${room}`);
  const clone = selfClone(o.clone);
  const run = o.run ?? defaultRun;
  const g = f.groups[t.sig];
  const lines: string[] = [];
  const done = (result: string, ...more: string[]) => {
    setTry(env, t.branch, { result });
    return [...lines, result, ...more];
  };
  const repo = repoKey(clone);
  const view = (n: number) => {
    const v = json(run('gh', ['pr', 'view', String(n), '-R', repo, '--json', 'state,mergedAt,headRefOid'], clone));
    return isObject(v) ? { state: String(v.state), mergedAt: typeof v.mergedAt === 'string' ? Date.parse(v.mergedAt) : NaN, head: String(v.headRefOid ?? '') } : undefined;
  };

  let n = t.pr;
  if (n !== undefined) {
    const v = view(n);
    if (v?.state === 'MERGED') {
      setTry(env, t.branch, { mergedAt: Number.isFinite(v.mergedAt) ? v.mergedAt : Date.now(), result: 'merged' });
      return [`PR #${n} is merged`, ...afterMerge(clone, run)];
    }
    if (v?.state === 'CLOSED') return done(`PR #${n} was closed without merging`);
  }
  // The same refusals whether the pull request exists or not: what is merged is the work as approved now.
  if (r.phase !== 'reported' && r.phase !== 'napping') throw new Error(`${room} has not reported yet (${r.phase})`);
  if (!r.approval) throw new Error(`the pass has not approved the work of ${room}`);
  if (r.approval.owed) throw new Error(`the pass approved ${room} but a mistake still has no check or reason; see its report`);
  if (!r.worktree || !existsSync(r.worktree) || !r.base) throw new Error(`the worktree of ${room} is gone`);
  if (git(r.worktree, ['rev-parse', 'HEAD']).out !== r.approval.head) throw new Error(`${room} has a commit that the pass did not approve`);
  if (git(r.worktree, ['status', '--porcelain']).out !== '') throw new Error(`the worktree of ${room} is not clean`);
  if (n === undefined && git(r.worktree, ['rev-list', '--count', `${r.base}..HEAD`]).out === '0') return done('nothing to ship: no change');
  const leak = leaks(r.worktree, r.base, r.approval.head, g, t.sig);
  if (leak) throw new Error(`not shipped: ${leak}. Remove it from the commits, or discard them`);
  const approved = r.approval.head;
  if (n === undefined || t.head !== approved) {
    // Without a plus: a head that is not a fast-forward of the branch is refused, and the pull request stays as it is.
    const pushed = run('git', ['push', 'origin', `${approved}:refs/heads/${t.branch}`], clone);
    if (!pushed.ok) return done(`push failed: ${pushed.err.split('\n')[0]}`);
    if (n !== undefined) {
      setTry(env, t.branch, { head: approved });
      lines.push(`pushed the newly approved commit to PR #${n}`);
    }
  }
  if (n === undefined) {
    const title = `fix: ${publicSig(t.sig)}`;
    const body = `Fixes the friction group \`${publicSig(t.sig)}\`, seen ${g?.count ?? 0} times.\n\nOpened by \`maitre-cli improve ship\`. It is merged by itself only when every gate holds; otherwise it waits for review.`;
    const made = run('gh', ['pr', 'create', '-R', repo, '--base', 'main', '--head', t.branch, '--title', title, '--body', body], clone);
    n = Number(/\/pull\/(\d+)/.exec(made.out)?.[1]);
    if (!made.ok || !Number.isInteger(n)) return done(`could not open the pull request: ${made.err.split('\n')[0] || made.out}`);
    setTry(env, t.branch, { pr: n, head: approved });
    lines.push(`opened PR #${n}: ${made.out}`);
  }

  // The merge base after a fresh fetch; a failed fetch leaves the last known main, which gives the same files.
  run('git', ['fetch', 'origin', 'main'], clone);
  const base = git(clone, ['merge-base', 'origin/main', approved]);
  const diff = git(clone, ['-c', 'core.quotePath=false', 'diff', '-z', '--name-only', '--no-renames', base.out, approved]);
  const files = base.ok && diff.ok ? diff.out.split('\0').filter(Boolean) : 'unknown';
  const merge = loadConfig(env, () => {}).improve.merge;
  const gh = view(n!);
  const early = earlyGates({ merge, head: gh?.head ?? '', approved, files });
  if (early.length > 0) return done(`PR #${n} left open: ${early.join('; ')}`);

  const waitMs = o.waitMs ?? 45 * 60_000;
  const pollMs = o.pollMs ?? 30_000;
  const started = Date.now();
  let checks: Check[] = [];
  for (;;) {
    const c = run('gh', ['pr', 'checks', String(n), '-R', repo, '--json', 'name,bucket'], clone);
    // gh exits 1 or 8 while checks fail or wait, and still prints them.
    const v = json(c);
    checks = Array.isArray(v) ? v.filter(isObject).map((x) => ({ name: String(x.name), bucket: String(x.bucket) })) : /no checks/i.test(c.err) ? [] : [{ name: 'checks', bucket: 'pending' }];
    const waiting = checks.some((x) => x.bucket === 'pending') || (checks.length === 0 && Date.now() - started < Math.min(waitMs, 5 * pollMs));
    if (!waiting || Date.now() - started >= waitMs) break;
    await sleep(pollMs);
  }
  const [owner, name] = repo.split('/');
  const q = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved} pageInfo{hasNextPage}}}}}';
  const tv = json(run('gh', ['api', 'graphql', '--raw-field', `query=${q}`, '--raw-field', `owner=${owner}`, '--raw-field', `name=${name}`, '--field', `number=${n}`], clone));
  const threads = isObject(tv) && isObject(tv.data) && isObject(tv.data.repository) && isObject(tv.data.repository.pullRequest) ? tv.data.repository.pullRequest.reviewThreads : undefined;
  const unresolved = isObject(threads) && Array.isArray(threads.nodes) && isObject(threads.pageInfo) && threads.pageInfo.hasNextPage === false ? threads.nodes.filter((x) => isObject(x) && x.isResolved !== true).length : 'unknown';
  // The head is read again: a push while CI ran must not be merged on the strength of the old run.
  const failed = mergeGates({ merge, checks, head: view(n!)?.head ?? '', approved, unresolved, files });
  if (failed.length > 0) return done(`PR #${n} left open: ${failed.join('; ')}`);

  const title = `fix: ${publicSig(t.sig)}`;
  const body = `Fixes the friction group \`${publicSig(t.sig)}\`, seen ${g?.count ?? 0} times.\n\nMerged by \`maitre-cli improve ship\` after every gate held.`;
  const merged = run('gh', ['pr', 'merge', String(n), '-R', repo, '--squash', '--match-head-commit', approved, '--subject', `${title} (#${n})`, '--body', body], clone);
  if (!merged.ok) return done(`PR #${n} left open: the merge was refused (${merged.err.split('\n')[0]})`);
  setTry(env, t.branch, { mergedAt: Date.now(), result: 'merged' });
  return [...lines, `merged PR #${n}`, ...afterMerge(clone, run)];
}
