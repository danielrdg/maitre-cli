// The crew tree as plain values for the sidebar. Nothing that changes by the clock alone, a heartbeat above
// all, goes in, so that an idle crew sends nothing.
import { roleOf } from '../../src/brigade.js';
import { crewTree, needsYou, type Chef, type Node, type Tree } from '../../src/crew.js';
import { clean } from '../../src/theme.js';
import { minutes, money } from '../../src/view.js';
import type { ChefItem, CommisItem, SidebarModel } from './api';
import { groupCommis } from './groups';
import { stateMark } from './look';

const cost = (usd: number): string => (usd > 0 ? money(usd) : '-');

function commis(n: Node, now: number): CommisItem {
  const r = n.rec;
  // Rounded up, as in the CLI's tree, so a countdown never reads "in 0m".
  const detail = n.state === 'reported' && n.archiveAt !== undefined && n.archiveAt > now ? `reported, archives in ${minutes(Math.ceil((n.archiveAt - now) / 60_000) * 60_000)}` : n.detail;
  return {
    room: r.room,
    kind: 'commis',
    ...stateMark(n.state),
    name: r.room,
    state: n.state,
    station: r.brigade ? roleOf(r.brigade.stage) : '-',
    model: clean(n.model ?? r.model ?? '-'),
    cost: cost(r.spend?.usd ?? 0),
    needsYou: needsYou(n),
    // In full: the page cuts it to the width and shows the rest on hover.
    detail: clean(detail),
  };
}

function chef(c: Chef, now: number): ChefItem {
  const hot = c.children.filter(needsYou).length;
  return {
    room: c.rec.room,
    kind: 'chef',
    ...stateMark(hot > 0 ? 'blocked' : c.state),
    name: c.rec.room,
    closed: c.state === 'away',
    detail: `${c.state === 'away' ? 'closed, ' : ''}${c.children.length} crew${hot > 0 ? ` · ${hot} needs you` : ''}`,
    cost: cost(c.children.reduce((a, k) => a + (k.rec.spend?.usd ?? 0), 0)),
    needsYou: hot > 0,
    crew: c.children.length,
    groups: groupCommis(c.children.map((k) => commis(k, now))),
  };
}

export function sidebarModel(tree: Tree, now: number): SidebarModel {
  return {
    // A closed chef with no open commis has nothing to show.
    chefs: tree.chefs.filter((c) => c.state !== 'away' || c.children.length > 0).map((c) => chef(c, now)),
    orphans: tree.orphans.map((o) => commis(o, now)),
    badge: [...tree.chefs.flatMap((c) => c.children), ...tree.orphans].filter(needsYou).length,
  };
}

export const snapshot = (env: NodeJS.ProcessEnv, now: number): SidebarModel => sidebarModel(crewTree(env, now), now);

export const findNode = (tree: Tree, room: string): Node | undefined => [...tree.chefs, ...tree.chefs.flatMap((c) => c.children), ...tree.orphans].find((n) => n.rec.room === room);
