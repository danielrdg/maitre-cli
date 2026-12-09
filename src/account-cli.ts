// `maitre-cli account …`
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { accountDir, accountEnv, addAccount, clearMark, describeMark, getAccount, marks, pickAccount, priority, removeAccount, useAccount } from './accounts.js';
import { parse, Usage } from './args.js';
import { loadConfig, type Account } from './config.js';
import { childEnv, claudeCommand } from './proc.js';
import { glyphs, lookOf, padEnd, painter } from './theme.js';

const print = (...lines: string[]) => process.stdout.write(lines.join('\n') + '\n');

// Whether Claude Code is signed in there. It reports more than this (including the email), which is not printed.
function signedIn(a: Account, env: NodeJS.ProcessEnv): boolean | undefined {
  try {
    const [cmd, ...pre] = claudeCommand(env);
    const r = spawnSync(cmd!, [...pre, 'auth', 'status', '--json'], { env: accountEnv(a.name, childEnv(env)).env, encoding: 'utf8', windowsHide: true, timeout: 20_000 });
    const loggedIn = (JSON.parse(r.stdout) as { loggedIn?: unknown }).loggedIn;
    return typeof loggedIn === 'boolean' ? loggedIn : undefined;
  } catch {
    return undefined;
  }
}

function list(env: NodeJS.ProcessEnv, checkLogin: boolean): void {
  const config = loadConfig(env);
  const paint = painter(lookOf(env));
  const g = glyphs(paint.look);
  if (config.accounts.length === 0) {
    print('no accounts configured: Claude uses the login in your environment', 'add one: maitre-cli account add work --current, then maitre-cli account add backup');
    return;
  }
  const out = marks(env);
  const width = Math.max(...config.accounts.map((a) => a.name.length)) + 2;
  priority(config).forEach((a, i) => {
    const mark = out[a.name];
    const login = checkLogin ? signedIn(a, env) : true;
    const state = mark
      ? paint.tone('red', `${g.fail} ${describeMark(mark)}`)
      : login === false
        ? paint.tone('gold', `${g.blocked} not signed in: maitre-cli account login ${a.name}`)
        : login === undefined
          ? paint.tone('gold', `${g.ghost} could not check the login`)
          : paint.tone('green', `${g.ok} ${checkLogin ? 'signed in' : 'available'}`);
    const active = a.name === config.active ? paint.tone('neon', g.pointer) : ' ';
    print(`${active} ${i + 1}. ${padEnd(paint.bold(a.name), width)}${state}  ${paint.dim(accountDir(a, env) ?? '(your current Claude config)')}`);
  });
  let next: string;
  try {
    next = `new work goes to ${paint.bold(pickAccount(config, out)!.name)}`;
  } catch (err) {
    next = paint.tone('red', (err as Error).message);
  }
  print('', `${next} ${paint.dim(`${g.dot} failover ${config.failover.enabled ? 'on' : 'off'}`)}`);
}

export async function accountCommand(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [sub, ...rest] = argv;
  const name = () => parse(rest, {}, 1).positionals[0]!;
  switch (sub) {
    case undefined:
    case 'list':
      list(env, false);
      return 0;
    case 'status':
      list(env, true);
      return 0;
    case 'add': {
      const { values, positionals } = parse(rest, { dir: { type: 'string' }, current: { type: 'boolean' } }, 1);
      const added = positionals[0]!;
      addAccount(added, { ...(values.dir ? { dir: values.dir } : {}), current: values.current === true }, env);
      const dir = accountDir(getAccount(loadConfig(env), added), env);
      if (dir) mkdirSync(dir, { recursive: true });
      if (values.current) print(dir ? `added ${added}: your current Claude login, from CLAUDE_CONFIG_DIR (${dir})` : `added ${added}: your current Claude login`);
      else print(`added ${added} (${dir}); sign in with: maitre-cli account login ${added}`);
      return 0;
    }
    case 'remove': {
      const gone = name();
      const dir = accountDir(getAccount(loadConfig(env), gone), env);
      removeAccount(gone, env);
      print(`removed ${gone}${dir ? `; its directory is still at ${dir}` : ''}`);
      return 0;
    }
    case 'use': {
      const picked = name();
      useAccount(picked, env);
      const mark = marks(env)[picked];
      print(`new work goes to ${picked} first; rooms already open stay on their account`);
      if (mark) print(`note: ${picked} is ${describeMark(mark)}. If that is no longer true: maitre-cli account reset ${picked}`);
      return 0;
    }
    case 'reset': {
      const target = getAccount(loadConfig(env), name()).name;
      clearMark(target, env);
      print(`${target} is available again`);
      return 0;
    }
    case 'login': {
      const target = name();
      const dir = accountDir(getAccount(loadConfig(env), target), env);
      if (dir) mkdirSync(dir, { recursive: true });
      const [cmd, ...pre] = claudeCommand(env);
      const r = spawnSync(cmd!, [...pre, 'auth', 'login'], { env: accountEnv(target, childEnv(env)).env, stdio: 'inherit' });
      return r.status ?? 1;
    }
    default:
      throw new Usage(`unknown command: account ${sub}`);
  }
}
