// `maitre-cli claude`: the user's own interactive session, registered as a chef. Nothing else creates one.
import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { accountEnv, describeMark, getAccount, marks, pickAccount } from './accounts.js';
import { selfCommand } from './crew.js';
import { loadConfig } from './config.js';
import { inheritedMcp } from './mcp.js';
import { alive, childEnv, claudeCommand } from './proc.js';
import { findRepos, inRepo } from './repos.js';
import { assertName, createRoom, isOpen, openChildren, readRoom, updateRoom, validName, type Room } from './rooms.js';
import { learned, vocabulary } from './vocab.js';

// A free room name from the folder: "app", then "app-2" while "app" is open in another terminal.
export function chefName(cwd: string, env: NodeJS.ProcessEnv): string {
  const slug = basename(cwd).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const base = validName(slug) ? slug : 'chef';
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    const r = readRoom(name, env);
    if (!isOpen(r) || (r.parent === undefined && !alive(r.chefPid))) return name;
  }
}

export function openChef(name: string, env: NodeJS.ProcessEnv, account?: string, cwd: string = process.cwd()): Room {
  assertName(name);
  const old = readRoom(name, env);
  const reopened = isOpen(old) ? old : undefined;
  const config = loadConfig(env);
  // A reopened room keeps its account: its conversation lives in that account's directory.
  const chosen = account ?? reopened?.account;
  const use = chosen !== undefined ? getAccount(config, chosen).name : pickAccount(config, marks(env))?.name;
  const room: Room = {
    room: name,
    createdAt: reopened?.createdAt ?? Date.now(),
    chefPid: process.pid,
    cwd,
    ...(use !== undefined ? { account: use } : {}),
  };
  createRoom(room, env, (r) => {
    if (!isOpen(r)) return;
    if (r.parent !== undefined) throw new Error(`${name} is a commis of ${r.parent}`);
    if (alive(r.chefPid) && r.chefPid !== process.pid) throw new Error(`${name} is already open in another terminal`);
  });
  return room;
}

const guide = (self: string, room: string, repos: string[], words: [string, string][]) =>
  [
    `This session is the chef room "${room}" of maitre-cli. When the user asks you to delegate, you can start headless Claude sessions (commis), each in its own git worktree:`,
    `  ${self} crew spawn <short-name> --brief "<complete task>" [--model <model>]`,
    `  ${self} crew            (their state)`,
    `  ${self} crew show <room> (a report or a question in full)`,
    `  ${self} crew answer <room> "<reply>"`,
    'A commis sees only its brief and the committed state of the repository. Bring their questions to the user.',
    'When a commis reports, asks or fails, a note headed "maitre-cli crew news" arrives with the user\'s next message. Tell the user what it says.',
    `Each commis is a brigade: a planner, a cook and a reviewer in turns, on different models, until the reviewer approves. Add --solo for a trivial task, to use a single session. ${self} crew talk <room> --no-follow shows what they said to each other.`,
    ...(repos.length > 0
      ? [
          `This folder holds several git repositories: ${repos.join(', ')}.`,
          'Each commis works in one of them: add --repo <name> to crew spawn. Choose the one the task is about, and ask the user when you cannot tell. A task that spans repositories gets one commis in each.',
        ]
      : []),
    'The user may dictate by voice, often mixing their language with English technical terms, so some words arrive misspelled or replaced by ones that sound alike. Read an odd word as the term it sounds like (maitre-cli, GitHub, a repository, branch or file here) and use the correct spelling in briefs. Ask when you cannot tell.',
    `When the user corrects such a word or confirms your guess, save it: ${self} vocab add "<as it arrived>" "<what was meant>". Never save a guess.`,
    `When a mistake turns up in code that you or the crew wrote (in a review, in CI, or found by the user), do not only fix it: add a check to that repository that fails if it comes back (a test, a lint rule, a type or a CI check, whichever catches the whole class), see it fail on the old code, and save it: ${self} rule add "<the mistake, as a rule for next time>" --guard <file of the check>${repos.length > 0 ? ' --repo <name>' : ''}. Without --guard it is kept as still owed. Every later commis in that repository is told. A brigade does this by itself for what its own reviewer sends back.`,
    ...(words.length > 0 ? [`Learned so far: ${learned(words).join('; ')}.`] : []),
  ].join('\n');

export function chefArgs(room: string, args: string[], env: NodeJS.ProcessEnv, cwd: string = process.cwd()): string[] {
  const self = selfCommand(env);
  const out = [...args];
  const has = (flag: string) => args.some((a) => a === flag || a.startsWith(`${flag}=`));
  // Passed on the command line so the user's own settings files stay untouched.
  const extra: string[] = [];
  if (!has('--settings')) {
    const config = loadConfig(env);
    const statusLine = config.statusLine ? { statusLine: { type: 'command', command: `${self} statusline` } } : {};
    // What this prints is added to the user's next message, so the chef hears of a report or a question
    // without anybody running crew.
    const news = config.news ? { hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `${self} crew news`, timeout: 10 }] }] } } : {};
    extra.push('--settings', JSON.stringify({ ...statusLine, ...news, permissions: { allow: [`Bash(${self} vocab add:*)`, `Bash(${self} rule add:*)`] } }));
  }
  if (!has('--append-system-prompt')) extra.push('--append-system-prompt', guide(self, room, inRepo(cwd) ? [] : findRepos(cwd), vocabulary(env)));
  return [...extra, ...out];
}

export async function runChef(room: Room, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const account = accountEnv(room.account, childEnv(env));
  const mark = room.account !== undefined ? marks(env)[room.account] : undefined;
  if (mark) process.stderr.write(`maitre-cli: account ${room.account} is ${describeMark(mark)}; --account <name> picks another\n`);
  if (account.dropped.length > 0) process.stderr.write(`maitre-cli: ignoring ${account.dropped.join(', ')} so that account ${room.account} uses its own login\n`);
  const [cmd, ...pre] = claudeCommand(env);
  // The terminal sends Ctrl+C to both processes; it is Claude's to handle.
  const ignore = () => {};
  process.on('SIGINT', ignore);
  try {
    return await new Promise<number>((done, fail) => {
      const child = spawn(cmd!, [...pre, ...inheritedMcp(room.account, env), ...chefArgs(room.room, args, env, room.cwd)], { env: { ...account.env, MAITRE_CLI_ROOM: room.room }, stdio: 'inherit' });
      child.on('error', fail);
      child.on('close', (code) => done(code ?? 1));
    });
  } finally {
    process.off('SIGINT', ignore);
    // A chef with an open crew stays on the books until the crew is gone.
    const kids = openChildren(room.room, env).length;
    updateRoom(room.room, () => ({ chefPid: undefined, ...(kids === 0 ? { archivedAt: Date.now() } : {}) }), env);
    if (kids > 0) process.stderr.write(`maitre-cli: ${room.room} still has ${kids} commis; see maitre-cli crew\n`);
  }
}
