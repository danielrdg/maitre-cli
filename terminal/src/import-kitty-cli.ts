// `npm run import-kitty -- [path] [--write]`: reads a kitty.conf and prints the `terminal` settings that match it.
// Nothing is written unless --write is given.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { kittyImport, writeImport } from './import-kitty';
import { readKitty } from './kitty';

const args = process.argv.slice(2);
const write = args.includes('--write');
const unknown = args.find((a) => a.startsWith('-') && a !== '--write');
if (unknown) {
  process.stderr.write(`unknown option ${unknown}\nusage: import-kitty [path] [--write]\n`);
  process.exit(2);
}
const path = args.find((a) => !a.startsWith('-')) ?? join(process.env.KITTY_CONFIG_DIRECTORY ?? join(homedir(), '.config', 'kitty'), 'kitty.conf');
try {
  const { map, warnings: read } = readKitty(path, (p) => readFileSync(p, 'utf8'));
  const imported = kittyImport(map);
  for (const w of [...read, ...imported.warnings]) process.stderr.write(`note: ${w}\n`);
  if (write) process.stdout.write(writeImport(imported, process.env).join('\n') + '\n');
  else {
    process.stdout.write(`# terminal settings for the "terminal" key of config.json\n${JSON.stringify({ terminal: imported.terminal }, null, 2)}\n`);
    if (imported.theme !== undefined) process.stdout.write(`\n# the theme, for <config dir>/themes/kitty.conf\n${imported.theme}`);
    process.stdout.write('\n# nothing was written; run again with --write to do it\n');
  }
} catch (err) {
  process.stderr.write(`import-kitty: ${(err as Error).message}\n`);
  process.exit(1);
}
