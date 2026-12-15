// The command line.
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isAbsolute, join } from 'node:path';
import { accountCommand } from './account-cli.js';
import { parse, Usage } from './args.js';
import { readTalk, type Line } from './brigade.js';
import { chefName, openChef, runChef } from './chef.js';
import { loadConfig } from './config.js';
import { canRunTests, commandOf } from './checks.js';
import { adopt, answer, archive, ask, crewTree, detach, logFile, news, prune, relink, report, spawnCommis } from './crew.js';
import { pickRepo } from './repos.js';
import { isOpen, listRooms, readRoom } from './rooms.js';
import { addRule, removeRule, repoKey, rules, tidyPath } from './rules.js';
import { frictionGroups, frictionTries } from './friction.js';
import { git } from './git.js';
import { autoPick, ship, startImprovement } from './improve.js';
import { dirs } from './paths.js';
import { supervise } from './supervisor.js';
import { clean, lookOf, painter, type Paint } from './theme.js';
import { money, renderCrew, renderDoctor, ROLE_TONE, statusLine } from './view.js';
import { addWord, removeWord, vocabulary } from './vocab.js';
import { watch } from './watch.js';

export const USAGE = `maitre-cli: Claude Code agents as a crew

  maitre-cli claude [--room <name>] [--account <name>] [-- <claude args>]
                                                         open your session (the chef)
  maitre-cli crew [--watch]                              the brigade, as a tree
  maitre-cli crew spawn <name> --brief "<task>" | --brief-file <path> [--repo <name>]
                        [--model <m>] [--chef <room>] [--account <name>] [--solo]
  maitre-cli crew talk [<room>] [--no-follow]            what the brigade says, as it happens
  maitre-cli crew show <room>                            a commis' report, question or error in full
  maitre-cli crew answer <room> "<text>"                 reply to a commis, or give it a follow-up
  maitre-cli crew relink <room> [--account <name>]       restart a commis, optionally on another account
  maitre-cli crew adopt <room> --into <chef>             give an orphan a new chef
  maitre-cli crew archive <room> [--discard]             remove it (--discard drops pending work)
  maitre-cli crew prune [--days <n>]                     forget rooms archived long ago
  maitre-cli crew doctor                                 ghosts, orphans and failures, with the fix
  maitre-cli crew news                                   what the crew reported or asked since last told
  maitre-cli account list | status                       accounts, in failover order
  maitre-cli account add <name> [--current | --dir <path>]
  maitre-cli account login <name>                        sign in to that account
  maitre-cli account use <name>                          prefer it for new work
  maitre-cli account reset <name>                        forget that it ran out
  maitre-cli account remove <name>                       (its directory is kept)
  maitre-cli vocab                                       words voice dictation gets wrong
  maitre-cli vocab add "<heard>" "<meant>" | remove "<heard>"
  maitre-cli rule [--repo <name>]                        mistakes found here, and the check that catches each
  maitre-cli rule add "<mistake>" [--guard <file>] [--repo <name>]
  maitre-cli rule remove <number> [--repo <name>]
  maitre-cli improve                                     where maitre-cli got in the way, most frequent first
  maitre-cli improve run [<n>] [--chef <room>]           start a brigade on maitre-cli's own clone for one group
  maitre-cli improve ship <room>                         open the pull request for an approved fix, and merge it only through the gates
  maitre-cli statusline                                  one line for Claude Code's status line

Run by a commis: maitre-cli crew report "<text>", maitre-cli crew ask "<question>"`;

const print = (...lines: string[]) => process.stdout.write(lines.join('\n') + '\n');

// The room this process runs inside, set by `maitre-cli claude` or by a supervisor.
function here(env: NodeJS.ProcessEnv): string {
  if (!env.MAITRE_CLI_ROOM) throw new Error('not inside a maitre-cli session (MAITRE_CLI_ROOM is not set)');
  return env.MAITRE_CLI_ROOM;
}

export function talkLine(l: Line, p: Paint, room?: string): string[] {
  const t = new Date(l.at);
  const time = p.dim(`${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`);
  const who = `${room ? p.dim(`${room} `) : ''}${p.bold(p.tone(ROLE_TONE[l.role] ?? 'cream', l.role))}${l.model ? p.dim(` (${clean(l.model)})`) : ''}`;
  if (l.kind === 'pass') return [`${time} ${p.tone('neon', `${p.look.unicode ? '──' : '--'} ${clean(l.text)}`)}`];
  if (l.kind === 'tool') return [`${time} ${who} ${p.dim(`${p.look.unicode ? '↳' : '>'} ${clean(l.text)}`)}`];
  return [`${time} ${who}`, ...l.text.split('\n').map((x) => `      ${clean(x)}`)];
}

// One room, or every open commis. Following ends when none of them is still at work.
async function talk(room: string | undefined, follow: boolean, paint: Paint, env: NodeJS.ProcessEnv): Promise<number> {
  if (room !== undefined && !readRoom(room, env)) throw new Error(`no room named ${room}`);
  const at = new Map<string, number>();
  const busy = (name: string) => {
    const r = readRoom(name, env);
    return isOpen(r) && (r.phase === 'starting' || r.phase === 'working');
  };
  for (;;) {
    const rooms = room !== undefined ? [room] : listRooms(env).filter((r) => r.parent !== undefined && (r.archivedAt === undefined || at.has(r.room))).map((r) => r.room);
    // Asked before reading, so the lines a room wrote while finishing are still printed.
    const more = rooms.some(busy);
    for (const name of rooms) {
      const { lines, next } = readTalk(name, env, at.get(name) ?? 0);
      at.set(name, next);
      for (const l of lines) print(...talkLine(l, paint, room === undefined ? name : undefined));
    }
    if (!follow || !more) return 0;
    await new Promise((f) => setTimeout(f, 400));
  }
}

async function crew(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const paint = painter(lookOf(env));
  const width = process.stdout.columns;
  const [sub, ...rest] = argv;
  switch (sub) {
    case undefined:
      print(...renderCrew(crewTree(env), { width, paint }));
      return 0;
    case '--watch':
    case 'watch':
      return watch(env);
    case 'doctor': {
      const { lines, healthy } = renderDoctor(crewTree(env), paint, width);
      print(...lines);
      return healthy ? 0 : 1;
    }
    case 'spawn': {
      const { values: v, positionals } = parse(rest, { brief: { type: 'string' }, 'brief-file': { type: 'string' }, model: { type: 'string' }, chef: { type: 'string' }, account: { type: 'string' }, repo: { type: 'string' }, solo: { type: 'boolean' } }, 1);
      if ((v.brief === undefined) === (v['brief-file'] === undefined)) throw new Usage('give one of --brief or --brief-file');
      const brief = (v.brief ?? readFileSync(v['brief-file']!, 'utf8')).trim();
      if (!brief) throw new Usage('the brief is empty');
      const chef = v.chef ?? env.MAITRE_CLI_ROOM;
      if (!chef) throw new Error('no chef: run this inside maitre-cli claude, or pass --chef <room>');
      const { crew: conf } = loadConfig(env);
      const r = spawnCommis({ chef, name: positionals[0]!, brief, cwd: process.cwd(), ...(v.repo ? { repo: v.repo } : {}), ...(v.model ? { model: v.model } : {}), ...(v.account ? { account: v.account } : {}), brigade: !v.solo && conf.brigade.enabled }, env);
      const tests = r.tools
        ? [`it may run the tests: ${r.tools.map(commandOf).join(', ')}`]
        : canRunTests(conf.allowedTools)
          ? []
          : [`it cannot run tests${r.brigade ? ', so the pass can only read the diff' : ''}: no test command was found; add a rule such as "Bash(npm test:*)" to crew.allowedTools`];
      print(`started ${r.room} (commis of ${r.parent}) on branch ${r.branch}${r.account ? `, account ${r.account}` : ''}`, `worktree: ${r.worktree}`, ...tests, ...(r.runners ? [`its pass may also run, for its own cases: ${r.runners.map(commandOf).join(', ')}`] : []), ...(r.brigade ? [`a brigade works on it; follow the talk: maitre-cli crew talk ${r.room}`] : []));
      return 0;
    }
    case 'talk': {
      const names = rest.filter((a) => a !== '--no-follow');
      if (names.length > 1 || names[0]?.startsWith('-')) throw new Usage('crew talk [<room>] [--no-follow]');
      return talk(names[0], names.length === rest.length && process.stdout.isTTY === true, paint, env);
    }
    case 'report':
    case 'ask': {
      const text = rest.join(' ').trim();
      if (!text) throw new Usage(`crew ${sub} needs a text`);
      const r = (sub === 'report' ? report : ask)(here(env), text, env);
      print(sub === 'report' ? `reported to ${r.parent}` : `question recorded for ${r.parent}; end your turn now and the answer will arrive as your next message`);
      return 0;
    }
    case 'news': {
      // Run by a hook of the chef session, which must never fail or stall because of it.
      try {
        const lines = env.MAITRE_CLI_ROOM ? news(env.MAITRE_CLI_ROOM, env) : [];
        if (lines.length > 0) print('maitre-cli crew news, since your last message:', ...lines.map((l) => `- ${l}`));
      } catch {
        // Nothing to say.
      }
      return 0;
    }
    case 'answer': {
      const [room, ...text] = rest;
      if (!room || !text.join(' ').trim()) throw new Usage('crew answer <room> "<text>"');
      answer(room, text.join(' '), env);
      print(`sent to ${room}`);
      return 0;
    }
    case 'show': {
      // Archived rooms too: the report is usually read after the commis is gone.
      const name = parse(rest, {}, 1).positionals[0]!;
      const r = readRoom(name, env);
      if (!r) throw new Error(`no room named ${name}`);
      const block = (title: string, text: string | undefined) => (text ? ['', paint.tone('gold', title), ...text.split('\n').map(clean)] : []);
      print(
        paint.bold(r.room) + paint.dim(`  ${r.parent ? `commis of ${r.parent}` : 'chef'}${r.archivedAt ? ', archived' : ''}`),
        ...(r.worktree ? [`worktree: ${r.worktree}`, `branch:   ${r.branch}`, `log:      ${logFile(r.room, env)}`] : []),
        ...(r.account ? [`account:  ${r.account}`] : []),
        ...(r.spend
          ? [
              `cost:     ${money(r.spend.usd)} at API prices, ${r.spend.turns} turn${r.spend.turns === 1 ? '' : 's'}, ${r.spend.in} tokens in, ${r.spend.out} out`,
              ...Object.entries(r.spend.by).map(([who, s]) => `          ${clean(who).padEnd(10)} ${money(s.usd).padStart(7)}  ${s.turns} turn${s.turns === 1 ? '' : 's'}`),
            ]
          : []),
        ...block('question', r.question),
        ...block('report', r.report?.text),
        ...block('error', r.failure?.text),
        ...block('napping', r.napReason),
      );
      return 0;
    }
    case 'relink': {
      const { values, positionals } = parse(rest, { account: { type: 'string' } }, 1);
      print(relink(positionals[0]!, values.account ? { account: values.account } : {}, env));
      return 0;
    }
    case 'adopt': {
      const { values, positionals } = parse(rest, { into: { type: 'string' } }, 1);
      if (!values.into) throw new Usage('crew adopt <room> --into <chef>');
      print(adopt(positionals[0]!, values.into, env));
      return 0;
    }
    case 'archive': {
      const { values, positionals } = parse(rest, { discard: { type: 'boolean' } }, 1);
      print(archive(positionals[0]!, { discard: values.discard === true }, env));
      return 0;
    }
    case 'prune': {
      const { values } = parse(rest, { days: { type: 'string' } }, 0);
      const days = values.days === undefined ? loadConfig(env).crew.keepDays : Number(values.days);
      if (!Number.isFinite(days) || days < 0) throw new Usage('crew prune [--days <n>]');
      const gone = prune(env, days);
      print(days === 0 ? 'crew.keepDays is 0: nothing is ever forgotten' : `forgot ${gone.length} room${gone.length === 1 ? '' : 's'} archived more than ${days} day${days === 1 ? '' : 's'} ago${gone.length > 0 ? `: ${gone.join(', ')}` : ''}`);
      return 0;
    }
    default:
      throw new Usage(`unknown command: crew ${sub}`);
  }
}

async function claude(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const own: Record<string, string> = {};
  const rest = [...argv];
  // Only our own leading flags are ours; everything after them goes to claude.
  while (rest[0] === '--room' || rest[0] === '--account') {
    const flag = rest.shift()!;
    const value = rest.shift();
    if (!value) throw new Usage(`${flag} needs a name`);
    own[flag] = value;
  }
  if (rest[0] === '--') rest.shift();
  try {
    prune(env);
  } catch {
    // Housekeeping never keeps a session from opening.
  }
  const room = openChef(own['--room'] ?? chefName(process.cwd(), env), env, own['--account']);
  try {
    // In the background and never in the way: a failure here is in the log of the improvement, not in the session.
    if (autoPick(env)) detach(['_improve', room.room], join(dirs(env).state, 'logs', 'improve.log'), env);
  } catch {
    // Opening a session never fails because of this.
  }
  return runChef(room, rest, env);
}

function vocab(argv: string[], env: NodeJS.ProcessEnv): number {
  const [sub, heard, meant, ...extra] = argv;
  if (sub === undefined || sub === 'list') {
    const words = vocabulary(env);
    print(...(words.length > 0 ? words.map(([from, to]) => `${clean(from).padEnd(28)} ${clean(to)}`) : ['no words saved yet']));
  } else if (sub === 'add' && heard && meant && extra.length === 0) {
    addWord(heard, meant, env);
    print(`saved: "${clean(heard)}" means "${clean(meant)}"`);
  } else if (sub === 'remove' && heard && meant === undefined) {
    removeWord(heard, env);
    print(`removed "${clean(heard)}"`);
  } else throw new Usage('vocab [list] | add "<heard>" "<meant>" | remove "<heard>"');
  return 0;
}

function rule(argv: string[], env: NodeJS.ProcessEnv): number {
  const sub = argv[0] === 'add' || argv[0] === 'remove' || argv[0] === 'list' ? argv[0] : undefined;
  const { values: v, positionals } = parse(sub ? argv.slice(1) : argv, { guard: { type: 'string' }, repo: { type: 'string' } }, sub === 'add' || sub === 'remove' ? 1 : 0);
  if (v.guard !== undefined && sub !== 'add') throw new Usage('--guard goes with rule add');
  const cwd = process.cwd();
  const root = (env.MAITRE_CLI_ROOM && readRoom(env.MAITRE_CLI_ROOM, env)?.cwd) || cwd;
  const top = git(pickRepo({ root, cwd, ...(v.repo ? { wanted: v.repo } : {}) }), ['rev-parse', '--show-toplevel']).out;
  const key = repoKey(top);
  if (sub === 'add') {
    const guard = v.guard === undefined ? undefined : tidyPath(v.guard);
    // Relative to the top of the repository, so it means the same from any folder and any clone.
    if (guard !== undefined && (isAbsolute(guard) || guard.split('/').includes('..') || !existsSync(join(top, guard)))) throw new Error(`no file ${guard} in ${top}; give its path from the top of the repository`);
    const r = addRule(key, { mistake: positionals[0]!, ...(guard !== undefined ? { guard } : {}) }, env);
    print(`saved for ${clean(key)}: ${clean(r.mistake)}`, r.guard ? `checked by ${clean(r.guard)}` : 'nothing checks this yet; add a check and save it again with --guard');
  } else if (sub === 'remove') {
    print(`removed from ${clean(key)}: ${clean(removeRule(key, Number(positionals[0]), env).mistake)}`);
  } else {
    const list = rules(key, env);
    print(...(list.length > 0 ? list.flatMap((r, i) => [`${i + 1}. ${clean(r.mistake)}`, `   ${r.guard ? `checked by ${clean(r.guard)}${existsSync(join(top, r.guard)) ? '' : ' (not in this checkout)'}` : `nothing checks this yet${r.why ? `: ${clean(r.why)}` : ''}`}`]) : [`no rules saved for ${clean(key)}`]));
  }
  return 0;
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

// What the friction log holds, most frequent first. The text is from other repositories: it is printed here and goes nowhere else.
function improve(env: NodeJS.ProcessEnv): number {
  const groups = frictionGroups(env);
  const tries = frictionTries(env);
  if (groups.length === 0) print('no friction recorded');
  groups.forEach((g, i) => {
    const names = g.rooms.slice(-3).map(clean).join(', ');
    print(
      `${i + 1}. ${g.count}× ${clean(g.sig)}`,
      `   first ${day(g.first)}, last ${day(g.last)}, ${g.rooms.length} room${g.rooms.length === 1 ? '' : 's'} (${names})`,
      ...(g.sample ? [`   e.g. ${clean(g.sample)}`] : []),
      ...tries.filter((t) => t.sig === g.sig).map((t) => `   tried: ${clean(t.room)} ${day(t.at)} ${t.mergedAt ? 'merged' : t.result ? clean(t.result) : t.pr ? `PR #${t.pr}` : t.state}`),
    );
  });
  return 0;
}

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'crew':
      return crew(rest, env);
    case 'claude':
      return claude(rest, env);
    case 'account':
      return accountCommand(rest, env);
    case 'vocab':
      return vocab(rest, env);
    case 'rule':
      return rule(rest, env);
    case 'improve': {
      if (rest[0] === 'ship') {
        if (rest.length !== 2) throw new Usage('improve ship <room>');
        print(...(await ship(rest[1]!, {}, env)).map(clean));
        return 0;
      }
      if (rest[0] !== 'run') {
        if (rest.length > 0) throw new Usage('improve | improve run [<n>] [--chef <room>] | improve ship <room>');
        return improve(env);
      }
      const { values, positionals } = parseArgs({ args: rest.slice(1), options: { chef: { type: 'string' } }, allowPositionals: true, strict: true });
      const n = positionals[0] === undefined ? undefined : Number(positionals[0]);
      if (positionals.length > 1 || (n !== undefined && !Number.isInteger(n))) throw new Usage('improve run [<n>] [--chef <room>]');
      const chef = values.chef ?? env.MAITRE_CLI_ROOM;
      if (!chef) throw new Error('no chef: run this inside maitre-cli claude, or pass --chef <room>');
      const r = startImprovement({ chef, ...(n !== undefined ? { n } : {}) }, env);
      print(`started ${r.room} on branch ${r.branch} to fix ${clean(r.improve ?? '')}`, `worktree: ${r.worktree}`, `follow the talk: maitre-cli crew talk ${r.room}`);
      return 0;
    }
    case 'statusline': {
      if (!env.MAITRE_CLI_ROOM) return 0;
      try {
        // Claude Code reads this through a pipe and shows its colours.
        print(statusLine(crewTree(env), env.MAITRE_CLI_ROOM, painter(lookOf({ ...env, FORCE_COLOR: env.FORCE_COLOR ?? '1' }, true))));
      } catch {
        // A status line never fails a session.
      }
      return 0;
    }
    case '_improve': {
      const r = startImprovement({ chef: rest[0]!, auto: true }, env);
      print(`started ${r.room} for ${r.improve}`);
      return 0;
    }
    case '_supervise':
      await supervise(rest[0]!, env);
      return 0;
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      print(USAGE);
      return 0;
    default:
      throw new Usage(`unknown command: ${cmd}`);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`maitre-cli: ${(err as Error).message}\n`);
  if (err instanceof Usage) process.stderr.write(`\n${USAGE}\n`);
  process.exitCode = err instanceof Usage ? 2 : 1;
}
