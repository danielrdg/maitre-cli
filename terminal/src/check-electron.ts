// Run by `npm start` and `npm run smoke` before Electron is launched. Apart from electron-bin.ts so that a test can bundle that one.
import { existsSync } from 'node:fs';
import { electronMissing } from './electron-bin';

const message = electronMissing('node_modules/electron', process.platform, existsSync, process.env);
if (message !== undefined) {
  process.stderr.write(message);
  process.exit(1);
}
