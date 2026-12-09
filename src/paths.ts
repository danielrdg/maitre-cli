// Where maitre-cli keeps its own files. The platform is an argument so every branch is testable anywhere.
import { homedir } from 'node:os';
import path from 'node:path';

export interface Dirs {
  config: string;
  state: string;
}

export function dirs(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home: string = homedir()): Dirs {
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (env.MAITRE_CLI_HOME) return { config: env.MAITRE_CLI_HOME, state: p.join(env.MAITRE_CLI_HOME, 'state') };
  if (platform === 'win32') {
    return {
      config: p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'maitre-cli'),
      state: p.join(env.LOCALAPPDATA || p.join(home, 'AppData', 'Local'), 'maitre-cli'),
    };
  }
  if (platform === 'darwin' && !env.XDG_CONFIG_HOME) {
    const base = p.join(home, 'Library', 'Application Support', 'maitre-cli');
    return { config: base, state: p.join(base, 'state') };
  }
  return {
    config: p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'maitre-cli'),
    state: p.join(env.XDG_STATE_HOME || p.join(home, '.local', 'state'), 'maitre-cli'),
  };
}
