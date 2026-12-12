// `node --test` takes a folder on Node 20 and a glob on Node 22, so the files are listed here.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = readdirSync(join('dist', 'test'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => join('dist', 'test', f));
if (files.length === 0) {
  console.error('no test files found');
  process.exit(1);
}
const res = spawnSync(process.execPath, ['--test', '--test-timeout=60000', ...files], { stdio: 'inherit' });
process.exit(res.status ?? 1);
