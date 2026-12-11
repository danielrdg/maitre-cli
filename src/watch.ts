// `maitre-cli crew --watch`: the tree, refreshed, with the selection moved by the keys the footer names.
import { emitKeypressEvents, type Key } from 'node:readline';
import { readTalk } from './brigade.js';
import { archive, crewTree, relink, type Tree } from './crew.js';
import { clean, clip, lookOf, painter } from './theme.js';
import { keys, renderCrew, rows } from './view.js';

export async function watch(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const { stdin, stdout } = process;
  const paint = painter(lookOf(env));
  if (!stdin.isTTY || !stdout.isTTY) {
    stdout.write(renderCrew(crewTree(env), { width: stdout.columns, paint }).join('\n') + '\n');
    return 0;
  }
  const folded = new Set<string>();
  let tree: Tree = { chefs: [], orphans: [] };
  let selected: string | undefined;
  let note = '';

  const list = () => rows(tree, folded);
  const draw = () => {
    if (!list().some((r) => r.room === selected)) selected = list()[0]?.room;
    const width = stdout.columns ?? 80;
    const node = list().find((r) => r.room === selected)?.node;
    const heard = selected && node?.state === 'working' ? readTalk(selected, env).lines.at(-1) : undefined;
    const said = node?.rec.question ?? node?.rec.failure?.text ?? node?.rec.napReason ?? node?.rec.report?.text ?? (heard ? `${heard.role}: ${heard.text}` : undefined);
    const detail = note || (said ? `${selected}: ${clean(said)}` : '');
    const lines = [...renderCrew(tree, { width, paint, folded, selected }), keys(paint), detail ? ` ${clip(detail, width - 2, paint.look)}` : ''];
    stdout.write(`\x1b[H\x1b[2J${lines.join('\n')}\n`);
  };
  const refresh = () => {
    try {
      tree = crewTree(env);
    } catch (err) {
      note = `could not read the rooms: ${(err as Error).message}`;
    }
    draw();
  };

  stdout.write('\x1b[?1049h\x1b[?25l');
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  refresh();
  const timer = setInterval(refresh, 2000);
  stdout.on('resize', draw);

  return new Promise<number>((done) => {
    const leave = () => {
      clearInterval(timer);
      stdin.off('keypress', onKey);
      stdout.off('resize', draw);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\x1b[?25h\x1b[?1049l');
      done(0);
    };
    const onKey = (_: string | undefined, key: Key) => {
      const all = list();
      const i = all.findIndex((r) => r.room === selected);
      const row = all[i];
      note = '';
      if (key.name === 'q' || (key.ctrl && key.name === 'c')) return leave();
      if (key.name === 'up' || key.name === 'k') selected = all[Math.max(0, i - 1)]?.room;
      else if (key.name === 'down' || key.name === 'j') selected = all[Math.min(all.length - 1, i + 1)]?.room;
      else if (key.name === 'left' && row) {
        const chef = row.depth === 0 ? row.room : row.node.rec.parent;
        if (chef && tree.chefs.some((c) => c.rec.room === chef)) {
          folded.add(chef);
          selected = chef;
        }
      } else if (key.name === 'right' && row) folded.delete(row.room);
      else if ((key.name === 'a' || key.name === 'r') && row) {
        try {
          note = key.name === 'a' ? archive(row.room, {}, env) : relink(row.room, {}, env);
        } catch (err) {
          note = (err as Error).message;
        }
        return refresh();
      }
      draw();
    };
    stdin.on('keypress', onKey);
  });
}
