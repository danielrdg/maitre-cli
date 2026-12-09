// Which repository a commis works in, for a chef opened in a folder that holds several.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { git } from './git.js';

const MAX = 60;
export const inRepo = (dir: string): boolean => git(dir, ['rev-parse', '--show-toplevel']).ok;

// A worktree of a clone has a .git file pointing into <clone>/.git/worktrees, and the clone is listed already.
// A submodule's points elsewhere, and so does a worktree of a bare repository.
function isWorktree(dir: string): boolean {
  try {
    return /[\\/]\.git[\\/]worktrees[\\/]/.test(readFileSync(join(dir, '.git'), 'utf8'));
  } catch {
    return false;
  }
}

// shortcut: two levels (<root>/<repo> and <root>/<org>/<repo>); a deeper clone is named by its path.
export function findRepos(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, prefix: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (found.length >= MAX) return;
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const path = join(dir, e.name);
      if (!existsSync(join(path, '.git'))) {
        if (depth > 1) walk(path, `${prefix}${e.name}/`, depth - 1);
      } else if (!isWorktree(path)) found.push(prefix + e.name);
    }
  };
  walk(root, '', 2);
  return found;
}

const isDir = (p: string) => statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;

// `wanted` is a path or a folder name. It is looked up from the chef's folder first, because the chef may
// have cd'd elsewhere since.
export function pickRepo(o: { root: string; cwd: string; wanted?: string }): string {
  const repos = findRepos(o.root);
  const list = repos.join(', ');
  if (o.wanted === undefined) {
    if (inRepo(o.cwd)) return o.cwd;
    if (repos.length === 1) return join(o.root, repos[0]!);
    throw new Error(repos.length > 0 ? `${o.cwd} is not inside a git repository; add --repo <name>: ${list}` : `${o.cwd} is not inside a git repository`);
  }
  const direct = [resolve(o.root, o.wanted), resolve(o.cwd, o.wanted)].find((p) => isDir(p) && inRepo(p));
  if (direct) return direct;
  const named = repos.filter((r) => basename(r) === o.wanted);
  if (named.length === 1) return join(o.root, named[0]!);
  if (named.length > 1) throw new Error(`several repositories are called ${o.wanted}; use one of: ${named.join(', ')}`);
  throw new Error(`no repository ${o.wanted}${list ? `; there are: ${list}` : ''}`);
}
