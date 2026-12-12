// The sidebar and the room view. All they show was written by agents or read from disk, so it is put in the
// page as text and never as markup.
import type { ChefItem, CommisGroup, CommisItem, Result, RoomHeader, RoomPanel, RoomUpdate, SidebarModel, TalkItem } from './api';
import { h } from './dom';
import { echoOf } from './talk';
import { renderMarkdown } from './ui-markdown';

function coloured(text: string, color: string, className = ''): HTMLSpanElement {
  const el = h('span', className, text);
  el.style.color = color;
  return el;
}

// ---- sidebar --------------------------------------------------------------------------------------------

// A row is filled again in place: the crew changes all the time, and a button that is replaced under the
// pointer loses the click.
function row(into: HTMLElement, item: ChefItem | CommisItem, click: () => void): HTMLButtonElement {
  const found = [...into.querySelectorAll<HTMLButtonElement>('.row')].find((r) => r.dataset.room === item.room && r.dataset.kind === item.kind);
  const el = found ?? h('button');
  el.type = 'button';
  el.className = `row ${item.kind}${item.needsYou ? ' hot' : ''}${el.classList.contains('current') ? ' current' : ''}`;
  el.dataset.room = item.room;
  el.dataset.kind = item.kind;
  el.onclick = click;
  const sub = [h('span', 'state', item.detail)];
  const title = [item.room, item.detail];
  if (item.kind === 'commis') {
    const where = item.station === '-' ? item.model : `${item.station} · ${item.model}`;
    sub.push(h('span', 'where', where));
    title.push(where);
  }
  // Here is all that the width cuts.
  el.title = title.join('\n');
  el.replaceChildren(h('div', '', coloured(item.mark, item.color), h('span', 'name', item.name), h('span', '', item.cost)), h('div', 'sub', ...sub));
  return el;
}

// The chefs whose finished commis are shown. Kept for as long as the page is.
const unfolded = new Set<string>();

// The element of this key that is in the list already, or a new one.
function keyed<K extends 'div' | 'button'>(into: HTMLElement, key: string, tag: K): HTMLElementTagNameMap[K] {
  const found = [...into.children].find((c) => (c as HTMLElement).dataset.key === key);
  const el = (found ?? h(tag)) as HTMLElementTagNameMap[K];
  el.dataset.key = key;
  return el;
}

export interface SidebarActions {
  chef(item: ChefItem): void;
  commis(room: string): void;
  // Rows came or went on a click here.
  redrawn(): void;
}

export function renderSidebar(into: HTMLElement, model: SidebarModel, on: SidebarActions): void {
  const commis = (c: CommisItem) => row(into, c, () => on.commis(c.room));
  const group = (chef: string, g: CommisGroup): HTMLElement[] => {
    const folds = g.key === 'finished';
    const head = keyed(into, `group ${chef} ${g.key}`, folds ? 'button' : 'div');
    const open = !folds || unfolded.has(chef);
    head.className = `group ${g.key}`;
    head.textContent = `${folds ? (open ? '▾ ' : '▸ ') : ''}${g.label} (${g.items.length})`;
    if (head instanceof HTMLButtonElement) {
      head.type = 'button';
      head.setAttribute('aria-expanded', String(open));
      head.onclick = () => {
        if (!unfolded.delete(chef)) unfolded.add(chef);
        renderSidebar(into, model, on);
        on.redrawn();
      };
    }
    return [head, ...(open ? g.items.map(commis) : [])];
  };
  const note = (key: string, className: string, text: string) => {
    const el = keyed(into, key, 'div');
    el.className = className;
    el.textContent = text;
    return el;
  };
  const next = [
    ...model.chefs.flatMap((c) => [row(into, c, () => on.chef(c)), ...c.groups.flatMap((g) => group(c.room, g))]),
    ...(model.orphans.length > 0 ? [note('orphans', 'heading', '(no chef)'), ...model.orphans.map(commis)] : []),
    ...(model.chefs.length + model.orphans.length === 0 ? [note('empty', 'empty', 'No rooms yet. Open one with “new chef”.')] : []),
  ];
  // The list itself is only rebuilt when rooms come, go or move.
  if (next.length === into.children.length && next.every((el, i) => into.children[i] === el)) return;
  const focused = document.activeElement;
  const had = into.contains(focused);
  into.replaceChildren(...next);
  // Moving an element takes the focus from it.
  if (had && focused instanceof HTMLElement && into.contains(focused)) focused.focus({ preventScroll: true });
}

// ---- room view ------------------------------------------------------------------------------------------

export interface RoomPane {
  el: HTMLElement;
  apply(update: RoomUpdate): void;
  show(): void;
  status(result: Result): void;
}

export interface RoomActions {
  answer(text: string): Promise<Result>;
  relink(): Promise<Result>;
  archive(): Promise<Result>;
}

export interface RoomPageOptions {
  // What the key that sends is called on this system.
  sendKey: string;
  openLink(url: string): void;
}

function button(text: string, click: () => void): HTMLButtonElement {
  const el = h('button', '', text);
  el.type = 'button';
  el.addEventListener('click', click);
  return el;
}

interface Entry {
  el: HTMLElement;
  // What was said, for a "say" line.
  body?: HTMLElement;
}

function talkEntry(l: TalkItem, openLink: (url: string) => void): Entry {
  const time = h('span', 'time', l.time);
  if (l.kind === 'pass') return { el: h('div', 'said pass', h('span', '', l.text), time) };
  const who = coloured(l.role, l.color, 'who');
  if (l.kind === 'tool') return { el: h('div', 'said tool', time, ' ', who, ` ↳ ${l.text}`) };
  const body = renderMarkdown(l.text, openLink);
  return { el: h('div', 'said say', h('div', 'meta', who, h('span', 'model', l.model), time), body), body };
}

// A very long talk is cut to its end.
const MAX_ENTRIES = 2000;
const PANEL_LABEL = { ask: 'asks', failed: 'failed', report: 'report', none: '' } as const;

export function createRoomPane(parent: HTMLElement, actions: RoomActions, options: RoomPageOptions): RoomPane {
  const head = h('header');
  const panel = h('section', 'asks');
  panel.hidden = true;
  const talk = h('div', 'talk');
  const nothing = h('p', 'empty', 'Nothing said yet.');
  nothing.hidden = true;
  // One column that scrolls; what acts stays under it.
  const scroll = h('div', 'scroll', panel, talk, nothing);
  scroll.tabIndex = 0;
  const form = h('div', 'reply');
  const status = h('span');
  status.setAttribute('role', 'status');
  let archived = false;
  let busy = false;
  // Follows the talk until the user scrolls up.
  let stick = true;
  // Where the first content goes, until the view can be seen and it is put there.
  let unplaced: 'panel' | 'end' | undefined;
  let loaded = false;
  let kind: RoomPanel['kind'] = 'none';
  let report = '';
  let field: HTMLTextAreaElement | undefined;
  let submit: HTMLButtonElement | undefined;
  // What was said, beside the element of each line.
  const items: TalkItem[] = [];
  const entries: Entry[] = [];
  // The line that only repeats the report.
  let echo: { item: TalkItem; entry: Entry; note: HTMLElement } | undefined;

  const show = (result: Result) => {
    status.textContent = result.text;
    status.className = result.ok ? '' : 'refused';
  };
  const enable = () => {
    for (const b of dock.querySelectorAll('button')) b.disabled = busy || archived;
  };
  // One action at a time, with its answer or its refusal in the status line.
  const run = async (action: () => Promise<Result>): Promise<boolean> => {
    if (busy || archived) return false;
    busy = true;
    enable();
    show({ ok: true, text: 'Working…' });
    try {
      const result = await action();
      show(result);
      return result.ok;
    } catch (err) {
      show({ ok: false, text: (err as Error).message });
      return false;
    } finally {
      busy = false;
      enable();
    }
  };
  const restart = button('Restart', () => void run(actions.relink));
  const archive = button('Archive', () => void run(actions.archive));
  const buttons = h('div', 'actions', restart, archive, status);
  const dock = h('div', 'dock', form, buttons);
  const el = h('div', 'view room', head, scroll, dock);
  parent.append(el);

  const toEnd = () => (scroll.scrollTop = scroll.scrollHeight);
  scroll.addEventListener('scroll', () => (stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 30));
  // A window or a field that grows must not leave the last line out of sight.
  new ResizeObserver(() => {
    if (stick && !unplaced) toEnd();
  }).observe(scroll);
  const place = () => {
    // A hidden element has no size to scroll in.
    if (!unplaced || el.hidden) return;
    if (unplaced === 'end') toEnd();
    else {
      scroll.scrollTop = 0;
      // All of it in sight is at the bottom too, and no scroll event will ever say so.
      stick = scroll.scrollHeight - scroll.clientHeight < 30;
    }
    unplaced = undefined;
  };

  const reply = (label: string, placeholder: string) => {
    const text = h('textarea');
    text.placeholder = `${placeholder} (${options.sendKey} sends)`;
    text.setAttribute('aria-label', placeholder);
    const send = () => {
      const value = text.value;
      void run(() => actions.answer(value)).then((ok) => {
        if (ok) text.value = '';
      });
    };
    text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
    });
    field = text;
    submit = button(label, send);
    submit.className = 'primary';
    form.replaceChildren(text);
    buttons.prepend(submit);
  };

  const renderPanel = (p: RoomPanel) => {
    panel.hidden = p.kind === 'none';
    panel.className = `asks ${p.kind}`;
    panel.replaceChildren(h('div', 'label', PANEL_LABEL[p.kind]), renderMarkdown(p.text, options.openLink));
    report = p.kind === 'report' ? p.text : '';
    restart.className = p.kind === 'failed' ? 'primary' : '';
    // The field stays while it is for the same thing, so what is being typed stays.
    if (p.kind === kind) return;
    kind = p.kind;
    const typing = field !== undefined && document.activeElement === field;
    form.replaceChildren();
    submit?.remove();
    field = submit = undefined;
    if (p.kind === 'ask') reply('Answer', 'Your answer');
    else if (p.kind === 'report') reply('Send follow-up', 'A follow-up for this commis');
    if (typing) (form.querySelector('textarea') ?? scroll).focus();
  };

  const renderHeader = (x: RoomHeader) => {
    const detail = h('span', 'detail', x.detail === x.state ? '' : x.detail);
    detail.title = x.detail;
    const meta = h('div', 'meta', [x.repo, x.branch, x.account, x.total].join(' · '));
    meta.title = x.costs.length > 0 ? x.costs.map((c) => `cost, ${c.station}: ${c.cost}`).join('\n') : 'No cost yet';
    head.replaceChildren(h('div', 'title', coloured(x.mark, x.color), h('h2', '', x.room), coloured(x.state, x.color), detail), meta);
    archived = x.archived;
  };

  const append = (lines: TalkItem[]) => {
    for (const line of lines) {
      const entry = talkEntry(line, options.openLink);
      items.push(line);
      entries.push(entry);
      talk.append(entry.el);
    }
    while (entries.length > MAX_ENTRIES) {
      items.shift();
      entries.shift()!.el.remove();
    }
  };

  // The report is in the panel, so the line that repeats it says so instead.
  const dedupe = () => {
    const i = report ? echoOf(report, items) : -1;
    const entry = i < 0 ? undefined : entries[i];
    if (entry === echo?.entry) return;
    if (echo) {
      const body = renderMarkdown(echo.item.text, options.openLink);
      echo.note.replaceWith(body);
      echo.entry.body = body;
      echo = undefined;
    }
    if (!entry?.body) return;
    const note = h('div', 'echo', 'The report, shown above.');
    entry.body.replaceWith(note);
    entry.body = note;
    echo = { item: items[i]!, entry, note };
  };

  return {
    el,
    status: show,
    show: () => {
      if (unplaced) place();
      else if (stick) toEnd();
      (field ?? scroll).focus({ preventScroll: true });
    },
    apply: (update) => {
      if (update.header) renderHeader(update.header);
      // Replaced only when it changed.
      if (update.panel) renderPanel(update.panel);
      enable();
      append(update.lines);
      dedupe();
      nothing.hidden = items.length > 0;
      if (!loaded && update.panel) {
        loaded = true;
        unplaced = update.panel.kind === 'none' ? 'end' : 'panel';
        stick = unplaced === 'end';
        // The view was shown before it had a field.
        if (document.activeElement === scroll) form.querySelector('textarea')?.focus({ preventScroll: true });
        place();
      } else if (stick && update.lines.length > 0 && !unplaced) {
        toEnd();
      }
    },
  };
}
