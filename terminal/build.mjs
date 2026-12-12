// Type-checks, then bundles the three parts: the main process, the preload script and the page.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', '.'], { stdio: 'inherit' });
if (tsc.status !== 0) process.exit(tsc.status ?? 1);

const common = { bundle: true, sourcemap: true, logLevel: 'warning' };
// electron and node-pty are loaded at run time: one is the host, the other is a native module.
const node = { ...common, platform: 'node', target: 'node20', format: 'cjs', external: ['electron', 'node-pty'] };
// The CLI's modules in ../src are ESM and find their files through import.meta.url, which CommonJS has not.
const cli = { define: { 'import.meta.url': '__maitreImportMetaUrl' }, banner: { js: 'var __maitreImportMetaUrl = require("node:url").pathToFileURL(__filename).href;' } };
await build({ ...node, ...cli, entryPoints: ['src/main.ts'], outfile: 'dist/main.cjs' });
// The preload script is sandboxed: it has no __filename and may require nothing but electron.
await build({ ...node, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.cjs' });
await build({ ...node, entryPoints: ['src/check-electron.ts'], outfile: 'dist/check-electron.cjs' });
await build({ ...node, entryPoints: ['src/desktop-cli.ts'], outfile: 'dist/desktop.cjs' });
await build({ ...node, ...cli, entryPoints: ['src/import-kitty-cli.ts'], outfile: 'dist/import-kitty.cjs' });
await build({ ...common, platform: 'browser', target: 'chrome120', format: 'iife', entryPoints: ['src/page.ts'], outfile: 'dist/page.js' });
rmSync('dist/test', { recursive: true, force: true });
const tests = readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`);
await build({ ...node, ...cli, entryPoints: tests, outdir: 'dist/test', entryNames: '[name]' });
mkdirSync('dist', { recursive: true });
for (const f of ['index.html', 'page.css']) cpSync(`src/${f}`, `dist/${f}`);
cpSync('node_modules/@xterm/xterm/css/xterm.css', 'dist/xterm.css');
