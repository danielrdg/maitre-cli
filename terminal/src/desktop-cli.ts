// `npm run install-desktop` and `npm run uninstall-desktop` (see package.json).
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { install, uninstall } from './desktop';

const action = process.argv[2];
if (action !== 'install' && action !== 'uninstall') {
  process.stderr.write('usage: node dist/desktop.cjs install|uninstall\n');
  process.exit(2);
}
// dist/desktop.cjs sits in dist/, one below the terminal folder.
const place = { platform: process.platform, home: homedir(), terminalDir: join(dirname(__filename), '..') };
const out = (action === 'install' ? install : uninstall)(place);
process.stdout.write(out.lines.join('\n') + '\n');
process.exit(out.ok ? 0 : 1);
