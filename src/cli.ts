// The command line.
import { readFileSync } from 'node:fs';
import { accountCommand } from './account-cli.js';
import { parse, Usage } from './args.js';
import { chefName, openChef, runChef } from './chef.js';
import { adopt, answer, archive, ask, crewTree, logFile, relink, report, spawnCommis } from './crew.js';
import { readRoom } from './rooms.js';
import { supervise } from './supervisor.js';
import { clean, lookOf, painter } from './theme.js';
import { renderCrew, renderDoctor, statusLine } from './view.js';
import { addWord, removeWord, vocabulary } from './vocab.js';
import { watch } from './watch.js';

export const USAGE = `maitre-cli: Claude Code agents as a crew

  maitre-cli claude [--room <name>] [--account <name>] [-- <claude args>]
                                                         open your session (the chef)
  maitre-cli crew [--watch]                              the brigade, as a tree
  maitre-cli crew spawn <name> --brief "<task>" | --brief-file <path> [--repo <name>]
                        [--model <m>] [--chef <room>] [--account <name>]
  maitre-cli crew show <room>                            a commis' report, question or error in full
  maitre-cli crew answer <room> "<text>"                 reply to a commis, or give it a follow-up
  maitre-cli crew relink <room> [--account <name>]       restart a commis, optionally on another account
  maitre-cli crew adopt <room> --into <chef>             give an orphan a new chef
  maitre-cli crew archive <room> [--discard]             remove it (--discard drops pending work)
  maitre-cli crew doctor                                 ghosts, orphans and failures, with the fix
  maitre-cli account list | status                       accounts, in failover order
  maitre-cli account add <name> [--current | --dir <path>]
  maitre-cli account login <name>                        sign in to that account
  maitre-cli account use <name>                          prefer it for new work
  maitre-cli account reset <name>                        forget that it ran out
  maitre-cli account remove <name>                       (its directory is kept)
  maitre-cli vocab                                       words voice dictation gets wrong
  maitre-cli vocab add "<heard>" "<meant>" | remove "<heard>"
  maitre-cli statusline                                  one line for Claude Code's status line

Run by a commis: maitre-cli crew report "<text>", maitre-cli crew ask "<question>"`;

const print = (...lines: string[]) => process.stdout.write(lines.join('\n') + '\n');

// The room this process runs inside, set by `maitre-cli claude` or by a supervisor.
function here(env: NodeJS.ProcessEnv): string {
  if (!env.MAITRE_CLI_ROOM) throw new Error('not inside a maitre-cli session (MAITRE_CLI_ROOM is not set)');
  return env.MAITRE_CLI_ROOM;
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
      const { values: v, positionals } = parse(rest, { brief: { type: 'string' }, 'brief-file': { type: 'string' }, model: { type: 'string' }, chef: { type: 'string' }, account: { type: 'string' }, repo: { type: 'string' } }, 1);
      if ((v.brief === undefined) === (v['brief-file'] === undefined)) throw new Usage('give one of --brief or --brief-file');
      const brief = (v.brief ?? readFileSync(v['brief-file']!, 'utf8')).trim();
      if (!brief) throw new Usage('the brief is empty');
      const chef = v.chef ?? env.MAITRE_CLI_ROOM;
      if (!chef) throw new Error('no chef: run this inside maitre-cli claude, or pass --chef <room>');
      const r = spawnCommis({ chef, name: positionals[0]!, brief, cwd: process.cwd(), ...(v.repo ? { repo: v.repo } : {}), ...(v.model ? { model: v.model } : {}), ...(v.account ? { account: v.account } : {}) }, env);
      print(`started ${r.room} (commis of ${r.parent}) on branch ${r.branch}${r.account ? `, account ${r.account}` : ''}`, `worktree: ${r.worktree}`);
      return 0;
    }
    case 'report':
    case 'ask': {
      const text = rest.join(' ').trim();
      if (!text) throw new Usage(`crew ${sub} needs a text`);
      const r = (sub === 'report' ? report : ask)(here(env), text, env);
      print(sub === 'report' ? `reported to ${r.parent}` : `question recorded for ${r.parent}; end your turn now and the answer will arrive as your next message`);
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
  const room = openChef(own['--room'] ?? chefName(process.cwd(), env), env, own['--account']);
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
