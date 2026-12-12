// The sidebar and the room view. All they show was written by agents or read from disk, so it is put in the
// page as text and never as markup.
import type { ChefItem, CommisItem, Result, RoomHeader, RoomPanel, RoomUpdate, SidebarModel, TalkItem } from './api';

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  // append() makes a text node of a string.
  el.append(...children);
  return el;
}

function coloured(text: string, color: string, className = ''): HTMLSpanElement {
  const el = h('span', className, text);
  el.style.color = color;
  return el;
}

// A row is filled again in place: the crew changes all the time, and a button that is replaced under the
// pointer loses the click.
function row(into: HTMLElement, item: ChefItem | CommisItem, click: () => void): HTMLButtonElement {
  const found = [...into.querySelectorAll<HTMLButtonElement>('.row')].find((r) => r.dataset.room === item.room && r.dataset.kind === item.kind);
  const el = found ?? h('button');
  el.type = 'button';
  el.className = `row ${item.kind}${item.needsYou ? ' hot' : ''}${el.classList.contains('current') ? ' current' : ''}`;
  el.title = `${item.room}\n${item.detail}`;
  el.dataset.room = item.room;
  el.dataset.kind = item.kind;
  el.onclick = click;
  const sub = item.kind === 'chef' ? [item.detail] : [item.detail, item.station === '-' ? item.model : `${item.station} · ${item.model}`];
  el.replaceChildren(h('div', '', coloured(item.mark, item.color), h('span', 'name', item.name), h('span', '', item.cost)), ...sub.map((s) => h('div', 'sub', h('span', '', s))));
  return el;
}

export function renderSidebar(into: HTMLElement, model: SidebarModel, on: { chef(item: ChefItem): void; commis(room: string): void }): void {
  const commis = (c: CommisItem) => row(into, c, () => on.commis(c.room));
  const next = [
    ...model.chefs.flatMap((c) => [row(into, c, () => on.chef(c)), ...c.children.map(commis)]),
    ...(model.orphans.length > 0 ? [h('div', 'heading', '(no chef)'), ...model.orphans.map(commis)] : []),
    ...(model.chefs.length + model.orphans.length === 0 ? [h('div', 'empty', 'No rooms yet. Open one with “new chef”.')] : []),
  ];
  // The list itself is only rebuilt when rooms come, go or move.
  const same = next.length === into.children.length && next.every((el, i) => into.children[i] === el || (el.className === 'heading' && into.children[i]!.className === 'heading'));
  if (!same) into.replaceChildren(...next);
}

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

function button(text: string, click: () => void): HTMLButtonElement {
  const el = h('button', '', text);
  el.type = 'button';
  el.addEventListener('click', click);
  return el;
}

function talkItem(l: TalkItem): HTMLElement {
  const time = h('span', 'time', `${l.time} `);
  if (l.kind === 'pass') return h('div', 'said', time, h('span', 'pass', `── ${l.text}`));
  const who: (Node | string)[] = [time, coloured(l.role, l.color, 'who'), h('span', 'model', l.model ? ` (${l.model})` : '')];
  return l.kind === 'tool' ? h('div', 'said', ...who, h('span', 'tool', ` ↳ ${l.text}`)) : h('div', 'said', ...who, `\n${l.text}`);
}

export function createRoomPane(parent: HTMLElement, actions: RoomActions): RoomPane {
  const head = h('header');
  const panel = h('section', 'asks');
  panel.hidden = true;
  const status = h('span');
  const talk = h('div', 'talk');
  let archived = false;
  let busy = false;
  // Follows the talk until the user scrolls up.
  let stick = true;
  talk.addEventListener('scroll', () => (stick = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 30));

  const show = (result: Result) => {
    status.textContent = result.text;
    status.className = result.ok ? '' : 'refused';
  };
  const enable = () => {
    for (const el of [...panel.querySelectorAll('button'), restart, archive]) el.disabled = busy || archived;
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
  const el = h('div', 'view room', head, panel, h('div', 'actions', restart, archive, status), talk);
  parent.append(el);

  const reply = (label: string, placeholder: string): HTMLElement[] => {
    const field = h('textarea');
    field.placeholder = `${placeholder} (Ctrl+Enter sends)`;
    const send = () => {
      const text = field.value;
      void run(() => actions.answer(text)).then((ok) => {
        if (ok) field.value = '';
      });
    };
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
    });
    return [field, button(label, send)];
  };

  const renderPanel = (p: RoomPanel) => {
    panel.hidden = p.kind === 'none';
    panel.className = `asks ${p.kind}`;
    panel.replaceChildren(
      h('pre', '', p.text),
      ...(p.kind === 'ask' ? reply('Answer', 'Your answer') : []),
      ...(p.kind === 'failed' ? [button('Restart', () => void run(actions.relink))] : []),
      ...(p.kind === 'report' ? reply('Send follow-up', 'A follow-up for this commis') : []),
    );
  };

  const renderHeader = (x: RoomHeader) => {
    const pairs: [string, string][] = [['state', x.detail], ['repository', x.repo], ['branch', x.branch], ['account', x.account], ...x.costs.map((c): [string, string] => [`cost, ${c.station}`, c.cost]), ['cost, total', x.total]];
    head.replaceChildren(h('h2', '', coloured(x.mark, x.color), ` ${x.room} `, coloured(x.state, x.color)), h('dl', '', ...pairs.flatMap(([k, v]) => [h('dt', '', k), h('dd', '', v)])));
    archived = x.archived;
  };

  return {
    el,
    status: show,
    show: () => {
      if (stick) talk.scrollTop = talk.scrollHeight;
    },
    apply: (update) => {
      if (update.header) renderHeader(update.header);
      // Replaced only when it changed, so what is being typed stays.
      if (update.panel) renderPanel(update.panel);
      enable();
      if (update.lines.length === 0) return;
      talk.append(...update.lines.map(talkItem));
      while (talk.childElementCount > 2000) talk.firstElementChild!.remove();
      if (stick) talk.scrollTop = talk.scrollHeight;
    },
  };
}
