// The command line.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chefName, openChef, runChef } from './chef.js';
import { adopt, answer, archive, ask, crewTree, logFile, relink, report, spawnCommis } from './crew.js';
import { openRoom } from './rooms.js';
import { supervise } from './supervisor.js';
import { clean, lookOf, painter } from './theme.js';
import { renderCrew, renderDoctor, statusLine } from './view.js';
import { watch } from './watch.js';

export const USAGE = `maitre-cli: Claude Code agents as a crew

  maitre-cli claude [--room <name>] [-- <claude args>]   open your session (the chef)
  maitre-cli crew [--watch]                              the brigade, as a tree
  maitre-cli crew spawn <name> --brief "<task>" | --brief-file <path> [--model <m>] [--chef <room>]
  maitre-cli crew show <room>                            a commis' report, question or error in full
  maitre-cli crew answer <room> "<text>"                 reply to a commis, or give it a follow-up
  maitre-cli crew relink <room>                          restart a commis that stopped
  maitre-cli crew adopt <room> --into <chef>             give an orphan a new chef
  maitre-cli crew archive <room> [--discard]             remove it (--discard drops pending work)
  maitre-cli crew doctor                                 ghosts, orphans and failures, with the fix
  maitre-cli statusline                                  one line for Claude Code's status line

Run by a commis: maitre-cli crew report "<text>", maitre-cli crew ask "<question>"`;

class Usage extends Error {}

const print = (...lines: string[]) => process.stdout.write(lines.join('\n') + '\n');

function parse<T extends Record<string, { type: 'string' | 'boolean' }>>(args: string[], options: T, positionals: number) {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (err) {
    throw new Usage((err as Error).message);
  }
  if (parsed.positionals.length !== positionals) throw new Usage(`expected ${positionals} argument${positionals === 1 ? '' : 's'}`);
  return parsed;
}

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
      const { lines, healthy } = renderDoctor(crewTree(env), paint);
      print(...lines);
      return healthy ? 0 : 1;
    }
    case 'spawn': {
      const { values: v, positionals } = parse(rest, { brief: { type: 'string' }, 'brief-file': { type: 'string' }, model: { type: 'string' }, chef: { type: 'string' } }, 1);
      if ((v.brief === undefined) === (v['brief-file'] === undefined)) throw new Usage('give one of --brief or --brief-file');
      const brief = (v.brief ?? readFileSync(v['brief-file']!, 'utf8')).trim();
      if (!brief) throw new Usage('the brief is empty');
      const chef = v.chef ?? env.MAITRE_CLI_ROOM;
      if (!chef) throw new Error('no chef: run this inside maitre-cli claude, or pass --chef <room>');
      const r = spawnCommis({ chef, name: positionals[0]!, brief, cwd: process.cwd(), ...(v.model ? { model: v.model } : {}) }, env);
      print(`started ${r.room} (commis of ${r.parent}) on branch ${r.branch}`, `worktree: ${r.worktree}`);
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
      const r = openRoom(parse(rest, {}, 1).positionals[0]!, env);
      const block = (title: string, text: string | undefined) => (text ? ['', paint.tone('gold', title), ...text.split('\n').map(clean)] : []);
      print(
        paint.bold(r.room) + (r.parent ? paint.dim(`  commis of ${r.parent}`) : paint.dim('  chef')),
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
      print(relink(parse(rest, {}, 1).positionals[0]!, {}, env));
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
  let name: string | undefined;
  const rest = [...argv];
  // Only our own leading flags are ours; everything after them goes to claude.
  while (rest[0] === '--room') {
    rest.shift();
    name = rest.shift();
    if (!name) throw new Usage('--room needs a name');
  }
  if (rest[0] === '--') rest.shift();
  const room = openChef(name ?? chefName(process.cwd(), env), env);
  return runChef(room, rest, env);
}

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'crew':
      return crew(rest, env);
    case 'claude':
      return claude(rest, env);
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
