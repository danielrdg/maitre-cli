// Type-checks, then bundles the three parts: the main process, the preload script and the page.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';

const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', '.'], { stdio: 'inherit' });
if (tsc.status !== 0) process.exit(tsc.status ?? 1);

const common = { bundle: true, sourcemap: true, logLevel: 'warning' };
// electron and node-pty are loaded at run time: one is the host, the other is a native module.
const node = { ...common, platform: 'node', target: 'node20', format: 'cjs', external: ['electron', 'node-pty'] };
await build({ ...node, entryPoints: ['src/main.ts'], outfile: 'dist/main.cjs' });
await build({ ...node, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.cjs' });
await build({ ...common, platform: 'browser', target: 'chrome120', format: 'iife', entryPoints: ['src/page.ts'], outfile: 'dist/page.js' });
const tests = readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`);
if (tests.length > 0) await build({ ...common, platform: 'node', target: 'node20', format: 'esm', entryPoints: tests, outdir: 'dist/test', outExtension: { '.js': '.test.js' }, entryNames: '[name]', external: ['electron', 'node-pty'] });
mkdirSync('dist', { recursive: true });
cpSync('src/index.html', 'dist/index.html');
cpSync('node_modules/@xterm/xterm/css/xterm.css', 'dist/xterm.css');
