// Which program a new tab runs, on each system. Kept apart from Electron so it can be tested.
import { childEnv } from '../../src/proc.js';
import type { Settings } from './api';

export interface ShellChoice {
  file: string;
  args: string[];
}

export function defaultShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): ShellChoice {
  if (platform === 'win32') return { file: env.COMSPEC && /powershell|pwsh/i.test(env.COMSPEC) ? env.COMSPEC : 'powershell.exe', args: ['-NoLogo'] };
  // A login shell on macOS, where a program started from the Dock has no profile loaded.
  return { file: env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash'), args: platform === 'darwin' ? ['-l'] : [] };
}

// The user's choice over the system's. Another shell does not get the default one's arguments.
export function shellFor(settings: Pick<Settings, 'shell' | 'shellArgs'>, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): ShellChoice {
  const d = defaultShell(env, platform);
  if (settings.shell === undefined) return { file: d.file, args: settings.shellArgs ?? d.args };
  return { file: settings.shell, args: settings.shellArgs ?? (platform === 'darwin' ? ['-l'] : []) };
}

// What a tab inherits. Not the Claude session or the room the app may have been started from.
export function ptyEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(childEnv(env))) if (v !== undefined && k !== 'MAITRE_CLI_ROOM' && !k.startsWith('MAITRE_TERMINAL_')) out[k] = v;
  return { ...out, TERM_PROGRAM: 'maitre', COLORTERM: 'truecolor' };
}
