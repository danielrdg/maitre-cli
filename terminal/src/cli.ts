// Starting the maitre-cli program. Changing a room goes through it: the supervisor it starts must run under
// Node, not under Electron, and archiving runs git synchronously, which would freeze the window.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { findOnPath } from '../../src/proc.js';
import type { Result } from './api';

export const NOT_FOUND = 'maitre-cli was not found on PATH. Install it with npm link in the maitre-cli folder, then try again.';

// The argv that starts maitre-cli, or undefined when it is not installed.
export function cliCommand(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, exists?: (f: string) => boolean): string[] | undefined {
  const find = (name: string) => findOnPath([name], env, platform, exists);
  if (platform !== 'win32') {
    const found = find('maitre-cli');
    return found === undefined ? undefined : [found];
  }
  const exe = find('maitre-cli.exe');
  if (exe) return [exe];
  // A .cmd cannot be started without a shell, so run what the npm shim points at, with the Node on PATH.
  // Never process.execPath: inside the app that is Electron.
  const cmd = find('maitre-cli.cmd');
  const node = find('node.exe');
  if (!cmd || !node) return undefined;
  const js = path.win32.join(path.win32.dirname(cmd), 'node_modules', 'maitre-cli', 'bin', 'maitre-cli.js');
  return (exists ?? existsSync)(js) ? [node, js] : undefined;
}

export const actionArgs = (action: 'answer' | 'relink' | 'archive', room: string, text?: string): string[] => ['crew', action, room, ...(text !== undefined ? [text] : [])];

// Runs one command, with no shell, and says what it answered or why it refused.
export function runCli(argv: string[], args: string[], env: NodeJS.ProcessEnv): Promise<Result> {
  return new Promise((done) => {
    const [file, ...pre] = argv;
    try {
      execFile(file!, [...pre, ...args], { env, timeout: 120_000, windowsHide: true }, (err, stdout, stderr) => {
        if (!err) return done({ ok: true, text: stdout.trim() });
        done({ ok: false, text: stderr.trim().replace(/^maitre-cli: /, '') || err.message });
      });
    } catch (err) {
      done({ ok: false, text: (err as Error).message });
    }
  });
}
