// What the view of one room says: its header, what it needs from the user, and the talk.
import { readTalk, type Line } from '../../src/brigade.js';
import type { Node } from '../../src/crew.js';
import type { Room } from '../../src/rooms.js';
import { clean } from '../../src/theme.js';
import { money, ROLE_TONE } from '../../src/view.js';
import type { RoomHeader, RoomPanel, TalkItem } from './api';
import { cleanLines, rgb, stateMark } from './look';

// A very long talk is cut to its end.
const MAX_LINES = 2000;

export function roomHeader(rec: Room, node: Node | undefined): RoomHeader {
  // Not in the tree: it was archived.
  const look = node ? stateMark(node.state) : { mark: '-', color: rgb('grey') };
  return {
    room: rec.room,
    ...look,
    state: node?.state ?? 'archived',
    detail: clean(node?.detail ?? 'archived'),
    repo: clean(rec.repo ?? '-'),
    branch: clean(rec.branch ?? '-'),
    account: clean(rec.account ?? '-'),
    costs: Object.entries(rec.spend?.by ?? {}).map(([station, s]) => ({ station: clean(station), cost: money(s.usd) })),
    total: rec.spend ? money(rec.spend.usd) : '-',
    archived: node === undefined,
  };
}

export function roomPanel(rec: Room): RoomPanel {
  const open = rec.archivedAt === undefined;
  if (open && rec.phase === 'asking' && rec.question !== undefined) return { kind: 'ask', text: cleanLines(rec.question) };
  if (open && rec.phase === 'failed' && rec.failure) return { kind: 'failed', text: cleanLines(`failed (${rec.failure.kind}): ${rec.failure.text}`) };
  if (rec.report) return { kind: 'report', text: cleanLines(rec.report.text) };
  return { kind: 'none', text: '' };
}

const two = (n: number): string => String(n).padStart(2, '0');

export function talkLines(lines: Line[]): TalkItem[] {
  return lines.map((l) => {
    // The file is read from disk: a line may lack what it should have.
    const t = new Date(Number.isFinite(l.at) ? l.at : NaN);
    const kind = l.kind === 'tool' || l.kind === 'pass' ? l.kind : 'say';
    return {
      time: Number.isNaN(t.getTime()) ? '' : `${two(t.getHours())}:${two(t.getMinutes())}`,
      role: clean(String(l.role)),
      color: rgb(ROLE_TONE[l.role] ?? 'cream'),
      model: clean(l.model ?? ''),
      kind,
      text: kind === 'say' ? cleanLines(String(l.text)) : clean(String(l.text)),
    };
  });
}

export function follow(room: string, env: NodeJS.ProcessEnv, from: number): { lines: TalkItem[]; next: number } {
  const { lines, next } = readTalk(room, env, from);
  return { lines: talkLines(lines.slice(-MAX_LINES)), next };
}
