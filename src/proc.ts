// Finding and stopping programs without a shell.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const isFile = (f: string): boolean => {
  try {
    return statSync(f).isFile();
  } catch {
    return false;
  }
};

export function findOnPath(names: string[], env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (f: string) => boolean = isFile): string | undefined {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const dirs = (env.PATH ?? env.Path ?? '').split(p.delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const full = p.join(dir, name);
      if (exists(full)) return full;
    }
  }
  return undefined;
}

// The argv that starts Claude Code. MAITRE_CLI_CLAUDE overrides it: a path, or a JSON array such as
// ["node","fake-claude.mjs"].
export function claudeCommand(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (f: string) => boolean = isFile): string[] {
  const over = env.MAITRE_CLI_CLAUDE;
  if (over) {
    if (!over.startsWith('[')) return [over];
    const argv: unknown = JSON.parse(over);
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === 'string')) throw new Error('MAITRE_CLI_CLAUDE must be a path or a JSON array of strings');
    return argv as string[];
  }
  if (platform !== 'win32') {
    const found = findOnPath(['claude'], env, platform, exists);
    if (found) return [found];
  } else {
    const exe = findOnPath(['claude.exe'], env, platform, exists);
    if (exe) return [exe];
    // Node will not start a .cmd without a shell, so start what the npm shim points at.
    const cmd = findOnPath(['claude.cmd'], env, platform, exists);
    if (cmd) {
      const pkg = path.win32.join(path.win32.dirname(cmd), 'node_modules', '@anthropic-ai', 'claude-code');
      const bin = path.win32.join(pkg, 'bin', 'claude.exe');
      if (exists(bin)) return [bin];
      const js = path.win32.join(pkg, 'cli.js');
      if (exists(js)) return [process.execPath, js];
      throw new Error(`found ${cmd} but not the program behind it; set MAITRE_CLI_CLAUDE to claude.exe`);
    }
  }
  throw new Error('claude is not on PATH; install Claude Code or set MAITRE_CLI_CLAUDE');
}

export function alive(pid: number | undefined): boolean {
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// Stops a detached process and its children. Windows has no process groups or SIGTERM: taskkill walks the tree.
export function killTree(pid: number): void {
  if (!alive(pid)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  }
}

export const onPath = (name: string, env: NodeJS.ProcessEnv = process.env): boolean =>
  findOnPath(process.platform === 'win32' ? [`${name}.cmd`, `${name}.exe`] : [name], env, process.platform, existsSync) !== undefined;

// Variables Claude Code sets for its own children: a session started from inside another must not inherit them.
const SESSION_VAR = /^(CLAUDECODE$|CLAUDE_PID$|CLAUDE_CODE_(SESSION|ENTRYPOINT|CHILD|MESSAGING|HOST|EXECPATH|SSE_PORT|SDK|ACCOUNT_UUID|ORGANIZATION_UUID|USER_EMAIL))/;

export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !SESSION_VAR.test(k)));
}
