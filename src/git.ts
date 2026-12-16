// Worktrees, and whether one still holds work that archiving would lose.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { findOnPath } from './proc.js';
import type { Room } from './rooms.js';

export function git(cwd: string, args: string[]): { ok: boolean; out: string; err: string } {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? r.error?.message ?? '').trim() };
}

export function mustGit(cwd: string, args: string[]): string {
  const r = git(cwd, args);
  if (!r.ok) throw new Error(`git ${args.join(' ')} failed: ${r.err}`);
  return r.out;
}

export type PrCheck = (cwd: string, branch: string) => { open: number[] } | 'unknown';

export const ghPrCheck: PrCheck = (cwd, branch) => {
  const gh = findOnPath(process.platform === 'win32' ? ['gh.exe'] : ['gh']);
  if (gh === undefined) return 'unknown';
  const r = spawnSync(gh, ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number'], { cwd, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  if (r.status !== 0) return 'unknown';
  try {
    return { open: (JSON.parse(r.stdout) as { number: number }[]).map((p) => p.number) };
  } catch {
    return 'unknown';
  }
};

// The commit and the uncommitted state of a worktree, to tell later whether the work changed. 'unknown' when git failed.
export function snapshot(dir: string): { head: string; status: string } {
  const head = git(dir, ['rev-parse', 'HEAD']);
  const status = git(dir, ['status', '--porcelain']);
  return { head: head.ok ? head.out : 'unknown', status: status.ok ? status.out : 'unknown' };
}

// The files the commits of a commis add or change. A file it deletes is not one of them.
export function changedFiles(room: Room): string[] {
  if (!room.worktree || !room.base) return [];
  const r = git(room.worktree, ['-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '--diff-filter=d', `${room.base}...HEAD`]);
  return r.ok && r.out !== '' ? r.out.split('\n') : [];
}

// Why the worktree cannot be removed yet, or undefined when nothing would be lost. When in doubt, it is pending.
export function pendingWork(room: Room, prCheck: PrCheck = ghPrCheck): string | undefined {
  const { worktree, base, baseBranch } = room;
  if (!worktree || !existsSync(worktree)) return undefined;
  const status = git(worktree, ['status', '--porcelain']);
  if (!status.ok) return 'git status failed in the worktree';
  if (status.out !== '') {
    const n = status.out.split('\n').length;
    return `uncommitted changes (${n} file${n === 1 ? '' : 's'})`;
  }
  if (!base) return 'unknown base commit';
  // Commits that are neither in the base nor merged into the branch the commis started from.
  const merged = baseBranch && git(worktree, ['rev-parse', '--verify', '--quiet', `refs/heads/${baseBranch}`]).ok ? [`refs/heads/${baseBranch}`] : [];
  const fresh = git(worktree, ['rev-list', '--count', 'HEAD', '--not', base, ...merged]);
  if (!fresh.ok) return 'could not compare with the base commit';
  if (fresh.out === '0') return undefined;
  const unpushed = git(worktree, ['rev-list', '--count', 'HEAD', '--not', base, ...merged, '--remotes']);
  if (!unpushed.ok) return 'could not compare with the remotes';
  if (unpushed.out !== '0') return `${unpushed.out} commit${unpushed.out === '1' ? '' : 's'} not pushed`;
  const head = git(worktree, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  const pr = prCheck(worktree, head);
  if (pr === 'unknown') return 'pushed, but could not check for an open PR (is gh signed in?)';
  return pr.open.length > 0 ? `PR #${pr.open[0]} is open` : undefined;
}
