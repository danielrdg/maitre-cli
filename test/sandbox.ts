// A throwaway home and git repository, with the fake Claude on call.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BIN = join(ROOT, 'bin', 'maitre-cli.js');

export interface Sandbox {
  home: string;
  repo: string;
  env: NodeJS.ProcessEnv;
  git(...args: string[]): string;
  config(value: unknown): void;
  // What the fake Claude was called with.
  calls(): { args: string[]; configDir: string | null; room?: string; role?: string; prompt?: string; secrets: string[] }[];
  // What the fake Codex was called with.
  codexCalls(): { args: string[]; envKeys: string[]; prompt: string; cwd: string }[];
  cli(...args: string[]): { code: number | null; out: string; err: string };
  done(): void;
}

export function sandbox(): Sandbox {
  const dir = mkdtempSync(join(tmpdir(), 'maitre-cli-'));
  const home = join(dir, 'home');
  const repo = join(dir, 'repo');
  mkdirSync(home);
  mkdirSync(repo);
  const log = join(dir, 'claude.log');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? process.env.Path,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    HOME: dir,
    USERPROFILE: dir,
    MAITRE_CLI_HOME: home,
    MAITRE_CLI_CLAUDE: JSON.stringify([process.execPath, join(ROOT, 'test', 'fake-claude.mjs')]),
    FAKE_CLAUDE_LOG: log,
    // Always set: no test may reach the real Codex.
    MAITRE_CLI_CODEX: JSON.stringify([process.execPath, join(ROOT, 'test', 'fake-codex.mjs')]),
    CODEX_HOME: join(dir, 'codex'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args: string[]) => {
    const r = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  writeFileSync(join(dir, '.gitconfig'), '[user]\n\tname = test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n');
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  return {
    home,
    repo,
    env,
    git,
    config: (value) => writeFileSync(join(home, 'config.json'), JSON.stringify(value)),
    calls: () => {
      try {
        return readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    },
    codexCalls: () => {
      try {
        return readFileSync(join(dir, 'codex', 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    },
    cli: (...args) => {
      const r = spawnSync(process.execPath, [BIN, ...args], { cwd: repo, env, encoding: 'utf8', timeout: 30_000 });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
    done: () => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
  };
}

export async function until(ok: () => boolean, what: string, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((f) => setTimeout(f, 20));
  }
}
