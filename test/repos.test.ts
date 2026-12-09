import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { chefArgs, openChef } from '../src/chef.js';
import { crewTree, spawnCommis } from '../src/crew.js';
import { findRepos } from '../src/repos.js';
import { painter } from '../src/theme.js';
import { renderCrew } from '../src/view.js';
import { sandbox, type Sandbox } from './sandbox.js';

const noStart = () => {};

// A plain folder holding clones, one of them a level further down, the way people keep them.
function workspace(s: Sandbox): string {
  const root = join(s.home, 'code');
  for (const path of ['api', 'org/web', '.hidden', 'node_modules/dep']) {
    const dir = join(root, path);
    mkdirSync(dir, { recursive: true });
    for (const args of [['init', '-q'], ['commit', '-q', '--allow-empty', '-m', 'start']]) assert.equal(spawnSync('git', args, { cwd: dir, env: s.env }).status, 0);
  }
  mkdirSync(join(root, 'notes'));
  // A linked worktree is the same repository again, so it is not listed.
  assert.equal(spawnSync('git', ['worktree', 'add', '-q', '-b', 'side', join(root, 'api--worktrees', 'side')], { cwd: join(root, 'api'), env: s.env }).status, 0);
  // Kept as a bare repository, where every checkout is a worktree: those are the only way in, so they count.
  for (const args of [['clone', '-q', '--bare', join(root, 'api'), join(root, 'proj', '.bare')], ['-C', join(root, 'proj', '.bare'), 'worktree', 'add', '-q', '-b', 'dev', join(root, 'proj', 'dev')]]) {
    assert.equal(spawnSync('git', args, { cwd: root, env: s.env }).status, 0);
  }
  return root;
}
const same = (a: string, b: string) => assert.equal(realpathSync.native(a), realpathSync.native(b));

test('finds the repositories under a folder, two levels down, skipping hidden and node_modules', () => {
  const s = sandbox();
  try {
    assert.deepEqual(findRepos(workspace(s)), ['api', 'org/web', 'proj/dev']);
  } finally {
    s.done();
  }
});

test('a chef outside any repository sends each commis to the one it names', () => {
  const s = sandbox();
  try {
    const root = workspace(s);
    openChef('code', s.env, undefined, root);
    const spawn = (name: string, repo?: string, cwd = root) => spawnCommis({ chef: 'code', name, brief: 'task', cwd, ...(repo ? { repo } : {}) }, s.env, noStart);
    assert.throws(() => spawn('x'), /--repo.*api, org\/web, proj\/dev/);
    assert.throws(() => spawn('x', 'nope'), /no repository nope.*api, org\/web/);
    same(spawn('a', 'api').repo!, join(root, 'api'));
    // By folder name alone, and from wherever the chef has cd'd to.
    same(spawn('b', 'web', join(root, 'api')).repo!, join(root, 'org', 'web'));
    // Inside a repository, no flag is needed.
    same(spawn('c', undefined, join(root, 'api')).repo!, join(root, 'api'));
    const tree = renderCrew(crewTree(s.env), { paint: painter({ color: 'none', unicode: true }), width: 110 }).join('\n');
    assert.match(tree, /code-a +api /);
    assert.match(tree, /code-b +web /);
  } finally {
    s.done();
  }
});

test('the chef is told which repositories it can use', () => {
  const s = sandbox();
  try {
    const root = workspace(s);
    const told = (cwd: string) => chefArgs('code', [], s.env, cwd).join('\n');
    assert.match(told(root), /api, org\/web[^]*--repo/);
    assert.doesNotMatch(told(join(root, 'api')), /--repo/);
  } finally {
    s.done();
  }
});
