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
import { clean } from './theme.js';

export type Role = 'sous-chef' | 'cuisinier' | 'passe';
// The second reviewer is a station of its own, but not one of the Claude roles that crew.brigade.roles sets.
export type Station = Role | 'inspecteur';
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
  // The optional second review by another vendor's model. Kept apart from `sessions`, which a move to another account clears.
  second?: Second;
}

// One point the second reviewer raised, and where it stands.
export interface Objection {
  id: string;
  file: string;
  line: number | null;
  problem: string;
  // An input and the wrong result.
  evidence: string;
  status: 'open' | 'fixed' | 'withdrawn';
}

// Everything needed to go on after the supervisor dies: how many calls were made, the thread, what was found.
export interface Second {
  // The call to make next. Absent while a Claude station has the turn, and when the review is over.
  next?: 'ask' | 'judge';
  // Codex calls started for this task. Never more than two.
  calls: number;
  thread?: string;
  objections: Objection[];
  dropped?: number;
  // The commit and `git status --porcelain` of the work the pass approved, or 'unknown'.
  head: string;
  status: string;
  // The report of that approval, and whether it left a check owed.
  passed: string;
  owed: boolean;
  // What the cuisinier answered to the objections.
  reply?: string;
  // How it ended. The text is the section of the report.
  outcome?: { ran: boolean; text: string };
  // Set once the report has the section: a later approval is of a follow-up and opens no round.
  final?: boolean;
  usage?: { in: number; out: number };
}

// What one Codex call gave back, already checked.
export type SecondAnswer =
  | { ok: true; verdict: 'APPROVED' | 'CHANGES' | 'UNABLE'; objections: Objection[]; dropped: number; thread?: string }
  | { ok: false; why: string };

export const roleOf = (s: Stage): Role => (s === 'plan' ? 'sous-chef' : s === 'cook' ? 'cuisinier' : 'passe');
export const stationOf = (b: Brigade): Station => (b.second?.next ? 'inspecteur' : roleOf(b.stage));
export const READ_ONLY: readonly Role[] = ['sous-chef', 'passe'];

const SHIPPED = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'roles');

// A role is a markdown file. One in <config>/roles replaces the one shipped here.
export function rolePrompt(role: (typeof ROLES)[number] | 'inspecteur', env: NodeJS.ProcessEnv = process.env): string {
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

// ---- second review: the text ----------------------------------------------------------------------------

const objectionLine = (o: Objection): string => `- ${clean(o.id)} [${o.status}] ${clean(o.file)}${o.line === null ? '' : `:${o.line}`} ${clean(o.problem)}`.slice(0, 160);

export const didNotHappen = (why: string): string => `Second review (codex) did not happen: ${clean(why).replace(/\.+$/, '').slice(0, 200)}.`;

// The section of the report: the outcome, a line for each objection, and what Codex used.
export function sectionOf(s: Pick<Second, 'objections' | 'dropped' | 'usage'>, note?: string): string {
  const n = (st: Objection['status']) => s.objections.filter((o) => o.status === st).length;
  const head = s.objections.length === 0 ? 'Second review (codex): no objection.' : `Second review (codex): ${n('fixed')} fixed, ${n('withdrawn')} withdrawn, ${n('open')} open${note ? ` (${clean(note).slice(0, 200)})` : ''}.`;
  return [head, ...s.objections.map(objectionLine), ...(s.dropped ? [`${s.dropped} more were dropped.`] : []), ...(s.usage ? [`Codex used ${s.usage.in} tokens in, ${s.usage.out} out.`] : [])].join('\n');
}

// Right after the first line, so that the cut at MAX_TEXT takes the notes and not the section.
const withSecond = (done: string, text: string): string => {
  const i = done.indexOf('\n');
  return i < 0 ? `${done}\n${text}` : `${done.slice(0, i)}\n${text}${done.slice(i)}`;
};

// A follow-up is approved after the review, so its section says which work the review covered.
const outcomeText = (sec: Second): string => (sec.outcome?.text ?? '').replace(/^Second review \(codex\)/, sec.final ? '$& of the work before the follow-up' : '$&');

// A station takes the work, with the message it starts with and the conversation it resumes.
function moveTo(b: Brigade, stage: Stage, prompt: string, more: Partial<Brigade> = {}): Partial<Room> {
  const next = { ...b, ...more, stage };
  return { brigade: next, prompt, sessionId: next.sessions[roleOf(stage)] };
}

// What happens after a station ends its turn having said `said`. `second` is set when the second review may run:
// the commit and the state of the worktree at this approval.
export function advance(r: Room, said: string, o: { rounds: number; planReview: boolean; changed?: string[]; second?: { head: string; status: string } }): Step {
  const b = r.brigade!;
  const to = (stage: Stage, prompt: string, more: Partial<Brigade> = {}) => moveTo(b, stage, prompt, more);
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
    // The cuisinier's answer to the second reviewer goes to Codex, not to the pass.
    if (b.second && !b.second.outcome && b.second.reply === undefined) return { note: 'cuisinier → inspecteur: the reply', patch: { brigade: { ...b, stage: 'review', second: { ...b.second, next: 'judge', reply: said.slice(0, MAX_PLAN) } } } };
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
    const done = `Approved at the pass after ${rounds} review${rounds === 1 ? '' : 's'}.${owed}\n\n${v.notes}`;
    const cleared = { ...b, owesGuards: undefined, guardsAsked: undefined };
    // A review that was done, or was skipped, is never opened again: the approval of the work it changed is the last.
    if (b.second) return { note: 'passe: approved', learned, approved: true, owed: owes || (!b.second.final && b.second.owed), friction, patch: { brigade: { ...cleared, second: { ...b.second, final: true } } }, done: withSecond(done, outcomeText(b.second)) };
    if (o.second) {
      const second: Second = { next: 'ask', calls: 0, objections: [], head: o.second.head, status: o.second.status, passed: done, owed: owes };
      return { note: 'passe → inspecteur: approved, sent for a second review', learned, friction, patch: { brigade: { ...cleared, second } } };
    }
    return { note: 'passe: approved', learned, approved: true, owed: owes, friction, patch: { brigade: cleared }, done };
  }
  if (rounds >= o.rounds) return { note: `passe: not approved after ${rounds} reviews`, friction: [{ kind: 'not-approved', detail: '', text: v.notes }], patch: { brigade: { ...b, owesGuards: true, guardsAsked: undefined } }, done: `NOT approved at the pass after ${rounds} reviews.${b.second?.outcome ? `\n\n${outcomeText(b.second)}\n\nStill open:` : ' Still open:'}\n\n${v.notes}` };
  return { note: 'passe → cuisinier: sent back', patch: to('cook', `The pass sent the work back:\n\n${v.notes}\n\nFix it. For each mistake in the code, also add a check that fails on the code as it was, so that it cannot come back unnoticed. Commit, and end with a short summary that names each check.`, { round: rounds, owesGuards: true, guardsAsked: undefined }) };
}

// What the cuisinier is told when Codex objected. It is built here, not in roles/cuisinier.md, which a user may replace.
function objectionsPrompt(r: Room, b: Brigade, list: Objection[]): string {
  const context = b.sessions.cuisinier ? '' : `${r.brief}\n\nThe plan:\n${b.plan ?? '(none)'}\n\n`;
  const items = list.map((o) => `- ${o.id} (${o.file}${o.line === null ? '' : `:${o.line}`}): ${o.problem}\n  Evidence: ${o.evidence}`).join('\n');
  return `${context}A second reviewer, from another vendor, read the diff of the work the pass approved. It saw only the diff and ran nothing. It objected to:\n\n${items}\n\nFor each id, do one of two things:\n- Fix it: add a check that fails without the fix, and commit.\n- Contest it, with evidence (an input and the result), when you can show that it is wrong or outside the task. Do not obey an objection you can show to be wrong.\n\nYour reply is judged once; there is no second round. End with one line for each id: "<id>: fixed" or "<id>: contested, <why>".`;
}

// What happens when a Codex call ends. `now` is the state of the worktree at this moment.
export function afterSecond(r: Room, a: SecondAnswer, now: { head: string; status: string }): Step {
  const b = r.brigade!;
  const sec = b.second!;
  const end = (text: string, ran: boolean, objections: Objection[] = sec.objections): Step => ({
    note: `inspecteur: second review ${ran ? 'done' : 'did not happen'}`,
    approved: true,
    owed: sec.owed,
    done: withSecond(sec.passed, text),
    patch: { brigade: { ...b, second: { ...sec, next: undefined, objections, outcome: { ran, text }, final: true } } },
  });
  if (sec.next === 'ask') {
    if (!a.ok) return end(didNotHappen(a.why), false);
    if (a.verdict === 'UNABLE') return end(didNotHappen('Codex said it could not review'), false);
    const found = { dropped: a.dropped, ...(sec.usage ? { usage: sec.usage } : {}) };
    if (a.verdict === 'APPROVED') return end(sectionOf({ objections: a.objections, ...found }), true, a.objections);
    const objections = a.objections.map((o): Objection => ({ ...o, status: 'open' }));
    const n = objections.length;
    return {
      note: `inspecteur → cuisinier: ${n} objection${n === 1 ? '' : 's'}`,
      patch: moveTo({ ...b, second: { ...sec, next: undefined, objections, dropped: a.dropped, ...(a.thread !== undefined ? { thread: a.thread } : {}) } }, 'cook', objectionsPrompt(r, b, objections)),
    };
  }
  // The call that judges the reply. An id Codex does not mention stays open, and a new one enters open.
  const failed = !a.ok ? a.why : a.verdict === 'UNABLE' ? 'Codex said it could not judge the reply' : undefined;
  const judged = a.ok && failed === undefined ? a.objections : [];
  const objections = [...sec.objections.map((o) => judged.find((j) => j.id === o.id) ?? o), ...judged.filter((j) => !sec.objections.some((o) => o.id === j.id)).map((j): Objection => ({ ...j, status: 'open' }))];
  const text = sectionOf({ objections, ...(sec.dropped ? { dropped: sec.dropped } : {}), ...(sec.usage ? { usage: sec.usage } : {}) }, failed === undefined ? undefined : `the reply was not judged: ${failed}`);
  // Work that is not committed, or that could not be told, counts as changed.
  const changed = [sec.head, sec.status, now.head, now.status].includes('unknown') || now.head !== sec.head || now.status !== sec.status;
  if (!changed) return end(text, true, objections);
  const context = b.sessions.passe ? '' : `${r.brief}\n\nThe plan it followed:\n${b.plan ?? '(none)'}\n\n${remind(b)}`;
  const lines = objections.map((o) => `- ${o.id} [${o.status}] ${o.problem}`).join('\n');
  const prompt = `${context}A second reviewer, from another vendor, objected to work you had approved. The cuisinier answered and changed the work. Where each objection stands:\n\n${lines}\n\nReview what is in this worktree now (git diff${r.base ? ` ${r.base}...HEAD` : ''}, git status) and give your verdict.`;
  return {
    note: 'inspecteur → passe: the work changed; confirm it',
    patch: moveTo({ ...b, second: { ...sec, next: undefined, objections, outcome: { ran: true, text } } }, 'review', prompt),
  };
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
