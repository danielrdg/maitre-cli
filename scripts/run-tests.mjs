// `node --test` takes no glob on Node 20 and the shells differ, so the files are listed here.
import { readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const files = readdirSync(join('dist', 'test'))
  .filter((f) => f.endsWith('.test.js'))
  .map((f) => join('dist', 'test', f));
if (files.length === 0) {
  console.error('no test files found');
  process.exit(1);
}

// macOS's temp folder is behind a symlink and Windows' may be a short 8.3 name: git prints the real path.
const real = realpathSync.native(tmpdir());
// Git for Windows' system config turns on core.autocrlf.
const env = { ...process.env, TMPDIR: real, TEMP: real, TMP: real, GIT_CONFIG_NOSYSTEM: '1' };
// The limit is for a whole file too, and the files that make many worktrees are slow on Windows.
const res = spawnSync(process.execPath, ['--test', '--test-timeout=180000', ...files], { stdio: 'inherit', env });
process.exit(res.status ?? 1);
