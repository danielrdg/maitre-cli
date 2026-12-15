// The brigade: one task passes through stations, each a separate Claude session with its own model and role.
// The sous-chef plans, the pass challenges the plan, the cuisinier does the work, and the pass checks it and
// sends it back until it approves. Everything said on the way is kept in the room's talk file.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Event } from './friction.js';
import { dirs } from './paths.js';
import { assertName, type Room } from './rooms.js';
import { tidyPath } from './rules.js';

export type Role = 'sous-chef' | 'cuisinier' | 'passe';
export type Stage = 'plan' | 'critique' | 'cook' | 'review';
export const ROLES = ['sous-chef', 'cuisinier', 'passe', 'plongeur'] as const;

export interface Brigade {
  stage: Stage;
  // How many times the pass has sent the work back.
  round: number;
  plan?: string;
  critiqued?: boolean;
  // The cases the pass wrote before the code existed. Kept here so that a pass that starts over, on another
  // account, still has them. Only ever sent to the pass.
  heldBack?: string;
  // The pass has sent work back and not yet said what will catch those mistakes next time.
  owesGuards?: boolean;
  // It approved without saying so and was asked. It is asked once.
  guardsAsked?: boolean;
  // One conversation per role, resumed when the work comes back to it.
  sessions: Partial<Record<Role, string>>;
}

export const roleOf = (s: Stage): Role => (s === 'plan' ? 'sous-chef' : s === 'cook' ? 'cuisinier' : 'passe');
export const READ_ONLY: readonly Role[] = ['sous-chef', 'passe'];

const SHIPPED = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'roles');

// A role is a markdown file. One in <config>/roles replaces the one shipped here.
export function rolePrompt(role: (typeof ROLES)[number], env: NodeJS.ProcessEnv = process.env): string {
  for (const dir of [join(dirs(env).config, 'roles'), SHIPPED]) {
    try {
      const text = readFileSync(join(dir, `${role}.md`), 'utf8').trim();
      if (text) return text;
    } catch {
      // Not there: try the next.
    }
  }
  throw new Error(`no role file for ${role}`);
}

// Only an explicit approval approves: a reviewer that forgot its verdict has not passed the work.
export function verdict(said: string): { approved: boolean; notes: string } {
  const all = [...said.matchAll(/^\W*VERDICT:\s*(APPROVED|CHANGES)\b.*$/gim)];
  const last = all.at(-1);
  return { approved: last?.[1]?.toUpperCase() === 'APPROVED', notes: (last ? said.replace(last[0], '') : said).trim() };
}

const MAX_PLAN = 20_000;

// The cases the pass will taste the work with stay with the pass.
export const withoutHeldBack = (said: string): string => said.replace(/^\W*HELD BACK\b[^]*$/im, '').trim();
export const heldBackOf = (said: string): string | undefined =>
  /^\W*HELD BACK\b.*\n([^]*)$/im.exec(said)?.[1]?.replace(/^\W*VERDICT:.*$/gim, '').trim().slice(0, MAX_PLAN) || undefined;
// For a pass with no conversation to resume.
export const remind = (b: Brigade | undefined): string => (b?.heldBack ? `Your held-back cases, written before any code existed:\n${b.heldBack}\n\n` : '');

// A mistake the pass sent back, and the file that now fails when it returns, or why nothing can.
export interface Guard {
  mistake: string;
  guard?: string;
  why?: string;
}

// The lines under GUARDS in an approval: "- <mistake> => <file>" or "- <mistake> => none: <why>".
export function guardsOf(said: string): Guard[] {
  const section = said.split(/^[\s#*]*GUARDS[\s:*]*$/m).slice(1).at(-1) ?? '';
  return section.split('\n').flatMap((l) => {
    const m = /^\s*(?:[-*]|\d+[.)])\s+(.+)\s+=>\s+(.+)$/.exec(l);
    if (!m) return [];
    const none = /^none\b[\s:,.-]*(.*)$/i.exec(m[2]!.trim());
    return [none ? { mistake: m[1]!, why: none[1] || 'no reason given' } : { mistake: m[1]!, guard: tidyPath(m[2]!) }];
  });
}

export interface Step {
  // What the talk shows for the hand-over.
  note: string;
  // Set when the brigade is finished: the report.
  done?: string;
  patch?: Partial<Room>;
  // Mistakes to remember for the next task in this repository.
  learned?: Guard[];
  // Set with `done`: the pass approved, and whether it still owes the check of a mistake it sent back.
  approved?: boolean;
  owed?: boolean;
  // Where maitre-cli got in the way at this step, for the friction log.
  friction?: Event[];
}

// What happens after a station ends its turn having said `said`.
export function advance(r: Room, said: string, o: { rounds: number; planReview: boolean; changed?: string[] }): Step {
  const b = r.brigade!;
  const to = (stage: Stage, prompt: string, more: Partial<Brigade> = {}): Partial<Room> => {
    const next = { ...b, ...more, stage };
    return { brigade: next, prompt, sessionId: next.sessions[roleOf(stage)] };
  };
  const cook = (plan: string, how: string) => ({ note: `sous-chef → cuisinier: ${how}`, patch: to('cook', `${r.brief}\n\nThe plan, from the sous-chef:\n${plan}`, { plan }) });

  if (b.stage === 'plan') {
    const plan = said.length > MAX_PLAN ? `${said.slice(0, MAX_PLAN)}\n\n[The plan was cut here: it is longer than ${MAX_PLAN} characters.]` : said;
    if (b.critiqued) return cook(plan, 'the revised plan');
    if (!o.planReview) return cook(plan, 'the plan');
    return { note: 'sous-chef → passe: a plan to challenge', patch: to('critique', `${r.brief}\n\nThe sous-chef's plan follows. No code has been written yet. Challenge it.\n\n${plan}`, { plan }) };
  }
  if (b.stage === 'critique') {
    const v = verdict(said);
    const heldBack = heldBackOf(said);
    const kept = heldBack ? { heldBack } : {};
    if (v.approved) {
      const step = cook(b.plan ?? '', 'the plan');
      return { note: 'passe → cuisinier: plan approved', patch: { ...step.patch, brigade: { ...step.patch.brigade!, ...kept } } };
    }
    return { note: 'passe → sous-chef: objections to the plan', patch: to('plan', `The pass objected to your plan:\n\n${withoutHeldBack(v.notes)}\n\nReply with the complete revised plan.`, { critiqued: true, ...kept }) };
  }
  if (b.stage === 'cook') {
    // A pass that has not seen the task yet needs it; one resumed from the critique or an earlier round does not.
    const context = b.sessions.passe ? '' : `${r.brief}\n\nThe plan it followed:\n${b.plan ?? '(none)'}\n\n${remind(b)}`;
    const diff = r.base ? `git diff ${r.base}...HEAD` : 'git diff';
    return { note: `cuisinier → passe: ready for review${b.round > 0 ? ` (round ${b.round + 1})` : ''}`, patch: to('review', `${context}The cuisinier says the work is ready:\n\n${said}\n\nReview what is in this worktree now (${diff}, git status).`) };
  }
  const v = verdict(said);
  const rounds = b.round + 1;
  if (v.approved) {
    const guards = b.owesGuards ? guardsOf(said) : [];
    // A check that the work does not contain is a promise, not a check.
    const absent = guards.filter((g) => g.guard !== undefined && !(o.changed ?? []).includes(g.guard));
    const missing = b.owesGuards && guards.length === 0 ? 'You sent work back in this task, and the approval has no GUARDS section.' : absent.length > 0 ? `These files are not among the ones the work adds or changes: ${absent.map((g) => g.guard).join(', ')}.` : undefined;
    if (missing && !b.guardsAsked) {
      return {
        note: 'passe: approved, but not what will catch the mistakes next time',
        patch: to('review', `${missing}\n\nFor each mistake you sent back, name the file in this work whose check fails if it returns. If there is none and one can be written, send the work back for it. Reply with your complete review, the GUARDS section and the verdict.`, { guardsAsked: true }),
      };
    }
    const learned = guards.map((g) => (absent.includes(g) ? { mistake: g.mistake, why: `${g.guard} was named but is not part of the work` } : g));
    const open = learned.filter((g) => g.guard === undefined);
    const owed = missing && guards.length === 0 ? '\n\nThe pass sent work back but did not say what will catch those mistakes next time.' : open.length > 0 ? `\n\nNothing checks these mistakes yet:\n${open.map((g) => `- ${g.mistake} (${g.why})`).join('\n')}` : '';
    // Asked once already, so a gap that is still there is owed.
    const owes = missing !== undefined || guards.some((g) => absent.includes(g) || g.why === 'no reason given');
    const friction: Event[] = missing !== undefined ? [{ kind: 'guards-owed', detail: guards.length === 0 ? 'no-section' : 'not-in-work', text: '' }] : [];
    return { note: 'passe: approved', learned, approved: true, owed: owes, friction, patch: { brigade: { ...b, owesGuards: undefined, guardsAsked: undefined } }, done: `Approved at the pass after ${rounds} review${rounds === 1 ? '' : 's'}.${owed}\n\n${v.notes}` };
  }
  if (rounds >= o.rounds) return { note: `passe: not approved after ${rounds} reviews`, friction: [{ kind: 'not-approved', detail: '', text: v.notes }], patch: { brigade: { ...b, owesGuards: true, guardsAsked: undefined } }, done: `NOT approved at the pass after ${rounds} reviews. Still open:\n\n${v.notes}` };
  return { note: 'passe → cuisinier: sent back', patch: to('cook', `The pass sent the work back:\n\n${v.notes}\n\nFix it. For each mistake in the code, also add a check that fails on the code as it was, so that it cannot come back unnoticed. Commit, and end with a short summary that names each check.`, { round: rounds, owesGuards: true, guardsAsked: undefined }) };
}

// ---- talk -----------------------------------------------------------------------------------------------

export interface Line {
  at: number;
  role: string;
  kind: 'say' | 'tool' | 'pass';
  text: string;
  model?: string;
}

export const talkFile = (room: string, env: NodeJS.ProcessEnv = process.env): string => join(dirs(env).state, 'talk', `${assertName(room)}.jsonl`);

// One writer per room, its supervisor, so appending needs no lock.
export function say(room: string, line: Omit<Line, 'at'>, env: NodeJS.ProcessEnv = process.env): void {
  const file = talkFile(room, env);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify({ at: Date.now(), ...line }) + '\n');
}

// The complete lines from byte `from` on, and where to read next.
export function readTalk(room: string, env: NodeJS.ProcessEnv = process.env, from = 0): { lines: Line[]; next: number } {
  let data: Buffer;
  try {
    data = readFileSync(talkFile(room, env));
  } catch {
    return { lines: [], next: from };
  }
  const end = data.lastIndexOf(10) + 1;
  if (end <= from) return { lines: [], next: from };
  const lines: Line[] = [];
  for (const l of data.subarray(from, end).toString('utf8').split('\n')) {
    try {
      const line: unknown = l ? JSON.parse(l) : undefined;
      // Valid JSON that is not an object is no line of talk.
      if (typeof line === 'object' && line !== null && !Array.isArray(line)) lines.push(line as Line);
    } catch {
      // A torn line is skipped.
    }
  }
  return { lines, next: end };
}
