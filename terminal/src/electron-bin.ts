// Whether Electron's binary is on disk. The electron 45 package has no install script, so `npm ci` does not
// download it. The names are those of electron/index.js (getPlatformPath). No electron or DOM here.
import { join } from 'node:path';

export const electronBinary = (platform: string): string =>
  platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : platform === 'win32' ? 'electron.exe' : 'electron';

// The message to show, or undefined when nothing is missing.
export function electronMissing(dir: string, platform: string, exists: (path: string) => boolean, env: Record<string, string | undefined>): string | undefined {
  // With this set, electron/index.js looks at nothing of its own.
  if (env.ELECTRON_OVERRIDE_DIST_PATH) return undefined;
  const missing = [join(dir, 'dist', electronBinary(platform)), join(dir, 'path.txt')].find((p) => !exists(p));
  if (missing === undefined) return undefined;
  return `Electron's binary is missing: ${missing}\nRun in terminal/: node node_modules/electron/install.js\n`;
}
