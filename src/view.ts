// What the brigade looks like: the tree, the doctor and the status line.
import { basename } from 'node:path';
import { diagnose, needsYou, type Chef, type Node, type State, type Tree } from './crew.js';
import { box, clean, clip, glyphs, padEnd, visibleLength, type Paint, type Tone } from './theme.js';

export const TONE: Record<State, Tone> = { open: 'blue', away: 'grey', starting: 'gold', working: 'green', blocked: 'red', reported: 'neon', napping: 'grey', failed: 'red', ghost: 'gold', orphan: 'red' };
// The colour of each station in the talk.
export const ROLE_TONE: Record<string, Tone> = { 'sous-chef': 'blue', cuisinier: 'green', passe: 'gold', inspecteur: 'red', plongeur: 'grey', commis: 'green' };

export function mark(state: State, p: Paint): string {
  const g = glyphs(p.look);
  const ch = { open: g.idle, away: g.nap, starting: g.idle, working: g.work, blocked: g.blocked, reported: g.plated, napping: g.nap, failed: g.fail, ghost: g.ghost, orphan: g.fail }[state];
  return p.tone(TONE[state], ch);
}

export function minutes(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
}

export const money = (usd: number): string => `$${usd.toFixed(2)}`;

export interface Row {
  room: string;
  node: Node | Chef;
  depth: 0 | 1;
  last: boolean;
}

// The visible rows in order, so the watcher can move a selection over them.
export function rows(tree: Tree, folded: ReadonlySet<string> = new Set()): Row[] {
  const out: Row[] = [];
  for (const c of tree.chefs) {
    out.push({ room: c.rec.room, node: c, depth: 0, last: false });
    if (!folded.has(c.rec.room)) c.children.forEach((k, i) => out.push({ room: k.rec.room, node: k, depth: 1, last: i === c.children.length - 1 }));
  }
  tree.orphans.forEach((o, i) => out.push({ room: o.rec.room, node: o, depth: 1, last: i === tree.orphans.length - 1 }));
  return out;
}

export interface RenderOpts {
  paint: Paint;
  width?: number;
  now?: number;
  selected?: string;
  folded?: ReadonlySet<string>;
}

export function renderCrew(tree: Tree, o: RenderOpts): string[] {
  const p = o.paint;
  const g = glyphs(p.look);
  const width = Math.max(60, Math.min(o.width ?? 80, 120));
  const now = o.now ?? Date.now();
  const folded = o.folded ?? new Set<string>();
  const list = rows(tree, folded);
  const commis = [...tree.chefs.flatMap((c) => c.children), ...tree.orphans];
  const need = commis.filter(needsYou).length;

  const left = (r: Row): string => {
    const prefix = r.depth === 0 ? `${folded.has(r.room) ? g.closed : g.open} ` : `  ${p.tone('gold', r.last ? g.last : g.branch)}`;
    const urgent = r.depth === 0 && (r.node as Chef).children.some(needsYou);
    const cursor = r.room === o.selected ? p.tone('neon', g.pointer) : ' ';
    return `${cursor}${prefix}${mark(urgent ? 'blocked' : r.node.state, p)} ${r.depth === 0 ? p.bold(r.room) : r.room}`;
  };
  const inner = width - 4;
  const accountW = 9;
  const modelW = 8;
  const ageW = 5;
  const leftW = Math.min(Math.floor(inner * 0.4), Math.max(16, ...list.map((r) => visibleLength(left(r)))) + 2);
  // The cost has a column when something was spent and the terminal is wide enough to keep the state readable.
  const costW = width >= 90 && commis.some((n) => n.rec.spend) ? 8 : 0;
  const stateW = inner - leftW - accountW - modelW - costW - ageW;
  const cols = (a: string, b: string, c: string, d: string, cost: string, e: string) =>
    padEnd(clip(a, leftW - 1, p.look), leftW) +
    padEnd(clip(b, stateW - 1, p.look), stateW) +
    padEnd(clip(c, accountW - 1, p.look), accountW) +
    padEnd(clip(d, modelW - 1, p.look), modelW) +
    (costW ? padEnd(clip(cost, costW - 1, p.look), costW) : '') +
    e;

  // A commis is labelled with its repository only when its chef has crew in more than one.
  const spread = new Set(tree.chefs.filter((c) => new Set(c.children.map((k) => k.rec.repo)).size > 1).map((c) => c.rec.room));
  const lines = [p.dim(cols('   room', 'state', 'account', 'model', 'cost', 'age'))];
  for (const r of list) {
    const n = r.node;
    // Orphans get a heading, so they do not read as the last chef's crew.
    if (n.rec.room === tree.orphans[0]?.rec.room) lines.push(p.dim('   (no chef)'));
    let state = n.detail;
    if (r.depth === 0) {
      const kids = (n as Chef).children;
      const hot = kids.filter(needsYou).length;
      state = `${n.state === 'away' ? 'closed, ' : ''}${kids.length} crew${hot > 0 ? ` ${g.dot} ${hot} needs you` : ''}`;
      if (hot > 0) state = p.tone('red', state);
    } else {
      // Rounded up, so a countdown never reads "in 0m".
      if (n.state === 'reported' && n.archiveAt !== undefined) state = n.archiveAt > now ? `reported, archives in ${minutes(Math.ceil((n.archiveAt - now) / 60_000) * 60_000)}` : 'reported';
      if (needsYou(n) || n.state === 'ghost' || n.state === 'orphan') state = p.tone(TONE[n.state], state);
      if (spread.has(n.rec.parent ?? '') && n.rec.repo) state = `${p.tone('blue', clean(basename(n.rec.repo)))}  ${state}`;
    }
    const spent = r.depth === 0 ? (n as Chef).children.reduce((a, k) => a + (k.rec.spend?.usd ?? 0), 0) : (n.rec.spend?.usd ?? 0);
    const line = cols(left(r), state, n.rec.account ?? '-', p.dim(clean(n.model ?? n.rec.model ?? '-')), spent > 0 ? money(spent) : '-', minutes(now - n.rec.createdAt));
    lines.push(r.room === o.selected ? p.select(padEnd(line, inner)) : line);
  }
  if (list.length === 0) lines.push(p.dim('   no rooms yet: open one with maitre-cli claude'));
  const title = `maitre crew ${g.dot} ${tree.chefs.length} chef${tree.chefs.length === 1 ? '' : 's'} ${g.dot} ${commis.length} commis${need > 0 ? ` ${g.dot} ${need} needs you` : ''}`;
  return box(title, lines, width, p);
}

// The key help the watcher shows under the tree.
export function keys(p: Paint): string {
  const arrows = p.look.unicode ? '↑↓ move  ←→ fold  ' : 'up/down move  left/right fold  ';
  return ` ${p.dim(arrows)}${p.bold('a')}${p.dim(' archive  ')}${p.bold('r')}${p.dim(' relink  ')}${p.bold('q')}${p.dim(' quit')}`;
}

export function renderDoctor(tree: Tree, p: Paint, width = 80): { lines: string[]; healthy: boolean } {
  const g = glyphs(p.look);
  const groups = diagnose(tree);
  const lines: string[] = [];
  const count = { ok: 0, ghost: 0, orphan: 0, failed: 0 };
  for (const grp of groups) {
    lines.push(p.bold(grp.chef) + (grp.chef === '(no chef)' ? '' : p.dim('  (chef)')));
    grp.findings.forEach((f, i) => {
      const last = i === grp.findings.length - 1;
      const sym = f.kind === 'ok' ? p.tone('green', g.ok) : f.kind === 'ghost' ? p.tone('gold', g.ghost) : p.tone('red', g.fail);
      lines.push(clip(`${p.tone('gold', last ? g.last : g.branch)} ${sym} ${f.room}  ${p.dim(f.detail)}`, width, p.look));
      if (f.fix !== undefined) lines.push(`${last ? ' ' : p.tone('gold', g.v)}    ${p.dim('fix: ')}${p.tone('neon', f.fix)}`);
      count[f.kind]++;
    });
  }
  if (groups.length === 0) lines.push(p.dim('no crew: nothing to check'));
  lines.push('', `${count.ok} healthy ${g.dot} ${count.ghost} ghost ${g.dot} ${count.orphan} orphan ${g.dot} ${count.failed} failed`);
  return { lines, healthy: count.ghost + count.orphan + count.failed === 0 };
}

// One line for Claude Code's status line: the room, its account, its crew and who needs you.
export function statusLine(tree: Tree, room: string, p: Paint): string {
  const g = glyphs(p.look);
  const all: (Node | Chef)[] = [...tree.chefs, ...tree.chefs.flatMap((c) => c.children), ...tree.orphans];
  const me = all.find((n) => n.rec.room === room);
  const kids = tree.chefs.find((c) => c.rec.room === room)?.children ?? [];
  const parts = [p.bold(p.tone('neon', p.look.unicode ? 'maître' : 'maitre')), p.tone('gold', `${g.closed} ${room}`)];
  if (me?.rec.account) parts.push(p.tone('cream', `[${me.rec.account}]`));
  if (kids.length > 0) parts.push(kids.map((k) => mark(k.state, p)).join(''), p.tone('cream', `${kids.length} crew`));
  const hot = kids.filter(needsYou).length;
  if (hot > 0) parts.push(p.bold(p.tone('red', `${g.blocked} ${hot} needs you`)));
  return parts.join(' ');
}
