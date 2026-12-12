// The page: tabs, keys and the sidebar, wired to the bridge.
import type { ITerminalOptions } from '@xterm/xterm';
import type { Look, TerminalApi } from './api';
import { h } from './dom';
import { bindingFor, label, sendLabel, type Action } from './keymap';
import { clampFont, clampSidebar, fitStyle, toCopy } from './layout';
import { TabList, tabLabel } from './tabs';
import { createRoomPane, renderSidebar, type RoomPane } from './ui-crew';
import { createTerm, type TermView } from './ui-term';

declare global {
  interface Window {
    maitre: TerminalApi;
  }
}

interface View {
  term?: TermView;
  room?: RoomPane;
  // The shell behind a terminal, once started and until it ends.
  pty?: number;
  // Started by the launch line: the tab goes when the command ends.
  closeOnExit?: boolean;
}

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

async function main(): Promise<void> {
  const api = window.maitre;
  const first = await api.settings();
  const { platform, windowsBuild } = first;
  let look = first.look;
  let settings = look.settings;

  const appEl = byId('app');
  const viewsEl = byId('views');
  const tabsEl = byId('tabs');
  const findbar = byId('findbar');
  const findInput = byId<HTMLInputElement>('find-input');
  const statusEl = byId('status');
  const tabs = new TabList();
  const views = new Map<number, View>();
  const ptys = new Map<number, number>();
  // Output that came before its tab knew the id.
  const early = new Map<number, string>();
  // What Ctrl+plus and Ctrl+minus changed; baseSize is the configured one, which Ctrl+0 goes back to.
  let fontSize = settings.fontSize;
  let baseSize = settings.fontSize;

  const termOptions = (): ITerminalOptions => ({
    fontFamily: settings.fontFamily,
    fontSize,
    lineHeight: settings.lineHeight,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink,
    scrollback: settings.scrollback,
    theme: look.xterm,
    ...(platform === 'win32' ? { windowsPty: { backend: 'conpty' as const, buildNumber: windowsBuild } } : {}),
  });
  const current = (): View | undefined => (tabs.active === undefined ? undefined : views.get(tabs.active));

  // ---- messages -------------------------------------------------------------------------------------------

  let statusTimer: number | undefined;
  const say = (text: string) => {
    statusEl.textContent = text;
    statusEl.hidden = false;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => (statusEl.hidden = true), 8000);
  };

  // ---- tabs -----------------------------------------------------------------------------------------------

  const markRows = () => {
    const tab = tabs.get(tabs.active);
    for (const row of byId('crew').querySelectorAll<HTMLElement>('.row')) row.classList.toggle('current', row.dataset.room === tab?.room && (row.dataset.kind === 'chef') === (tab?.kind === 'chef'));
  };

  // Only the words change: Claude animates its title, and a tab rebuilt under the pointer loses the click.
  const renderTitle = (id: number) => {
    const tab = tabs.get(id);
    const el = tabsEl.querySelector<HTMLElement>(`[data-tab="${id}"]`);
    if (!tab || !el) return;
    el.title = tabLabel(tab);
    el.firstElementChild!.textContent = tabLabel(tab);
    el.lastElementChild!.setAttribute('aria-label', `Close ${tabLabel(tab)}`);
  };

  const renderTabs = () => {
    tabsEl.replaceChildren(
      ...tabs.tabs.map((tab) => {
        const name = tabLabel(tab);
        const close = h('button', 'close', '×');
        close.type = 'button';
        close.title = `Close tab (${label(platform, 'closeTab')})`;
        close.setAttribute('aria-label', `Close ${name}`);
        close.addEventListener('click', (e) => {
          e.stopPropagation();
          closeTab(tab.id);
        });
        const el = h('div', `tab ${tab.kind}${tab.id === tabs.active ? ' current' : ''}`, h('span', 'label', name), close);
        el.setAttribute('role', 'tab');
        el.setAttribute('aria-selected', String(tab.id === tabs.active));
        el.tabIndex = 0;
        el.addEventListener('keydown', (e) => {
          // Not the keys meant for the close button inside.
          if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          activate(tab.id);
        });
        el.dataset.tab = String(tab.id);
        el.title = name;
        el.addEventListener('click', () => activate(tab.id));
        el.addEventListener('auxclick', (e) => {
          if (e.button === 1) closeTab(tab.id);
        });
        return el;
      }),
    );
    tabsEl.querySelector<HTMLElement>('.tab.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  function activate(id: number): void {
    tabs.activate(id);
    for (const [other, v] of views) (v.term ?? v.room)!.el.hidden = other !== tabs.active;
    findbar.hidden = true;
    const view = current();
    view?.term?.fit();
    view?.term?.term.focus();
    view?.room?.show();
    renderTabs();
    markRows();
  }

  function closeTab(id: number): void {
    const view = views.get(id);
    const tab = tabs.get(id);
    if (!view || !tab) return;
    if (view.pty !== undefined) {
      ptys.delete(view.pty);
      api.close(view.pty);
    }
    view.term?.dispose();
    view.room?.el.remove();
    if (tab.kind === 'room') api.closeRoom(tab.room!);
    views.delete(id);
    const next = tabs.close(id);
    // The last tab takes the window with it.
    if (next === undefined) window.close();
    else activate(next);
  }

  function addTerm(kind: 'shell' | 'chef', title: string, room?: string): { id: number; view: View; term: TermView } {
    const tab = tabs.add(kind, title, room);
    const term = createTerm(viewsEl, termOptions(), api.openLink);
    const view: View = { term };
    views.set(tab.id, view);
    term.term.onData((data) => {
      if (view.pty !== undefined) api.write(view.pty, data);
    });
    term.term.onResize((size) => {
      if (view.pty !== undefined) api.resize(view.pty, size);
    });
    term.term.onSelectionChange(() => {
      const text = toCopy(settings.copyOnSelect, term.term.getSelection());
      if (text !== undefined) api.clipboardWrite(text);
    });
    term.term.onTitleChange((t) => {
      tabs.setTitle(tab.id, t);
      renderTitle(tab.id);
    });
    activate(tab.id);
    return { id: tab.id, view, term };
  }

  function attach(id: number, view: View, pty: number): void {
    // Closed while the shell was starting.
    if (views.get(id) !== view) return api.close(pty);
    view.pty = pty;
    ptys.set(pty, id);
    view.term!.term.write(early.get(pty) ?? '');
    early.delete(pty);
    api.resize(pty, { cols: view.term!.term.cols, rows: view.term!.term.rows });
  }

  const size = () => {
    const term = current()?.term?.term;
    return { cols: Math.max(2, term?.cols ?? 80), rows: Math.max(1, term?.rows ?? 24) };
  };

  async function newShell(): Promise<void> {
    const { id, view, term } = addTerm('shell', 'shell');
    const opened = await api.open(size());
    if ('error' in opened) term.term.write(`${opened.error}\r\n`);
    else {
      if (opened.closeOnExit) view.closeOnExit = true;
      if (opened.title) {
        tabs.setTitle(id, opened.title);
        renderTitle(id);
      }
      attach(id, view, opened.id);
    }
  }

  let picking = false;
  async function newChef(): Promise<void> {
    // One folder picker at a time.
    if (picking) return;
    picking = true;
    try {
      const chef = await api.newChef(size());
      if (!chef) return;
      const { id, view, term } = addTerm('chef', chef.room, chef.room);
      if ('error' in chef) term.term.write(`${chef.error}\r\n`);
      else attach(id, view, chef.id);
    } finally {
      picking = false;
    }
  }

  async function openRoom(room: string): Promise<void> {
    const open = tabs.findRoom('room', room);
    if (open) return activate(open.id);
    const tab = tabs.add('room', room, room);
    const pane = createRoomPane(viewsEl, { answer: (text) => api.answer(room, text), relink: () => api.relink(room), archive: () => api.archive(room) }, { sendKey: sendLabel(platform), openLink: api.openLink });
    views.set(tab.id, { room: pane });
    activate(tab.id);
    const view = await api.openRoom(room);
    if ('error' in view) pane.status({ ok: false, text: view.error });
    else pane.apply(view);
  }

  api.onData((pty, data) => {
    const view = views.get(ptys.get(pty) ?? -1);
    if (view) view.term!.term.write(data);
    else early.set(pty, (early.get(pty) ?? '') + data);
  });
  api.onExit((pty, code) => {
    const id = ptys.get(pty);
    ptys.delete(pty);
    early.delete(pty);
    const view = views.get(id ?? -1);
    if (id === undefined || !view) return;
    view.pty = undefined;
    // A command from the launch line closes its tab. So does a shell the user left. A chef's last words, and a
    // failure, stay to be read.
    if (view.closeOnExit || (code === 0 && tabs.get(id)?.kind === 'shell')) closeTab(id);
    else view.term!.term.write(`\r\n[ended with code ${code}]\r\n`);
  });
  api.onRoom((room, update) => views.get(tabs.findRoom('room', room)?.id ?? -1)?.room?.apply(update));
  api.onNotice((room) => void openRoom(room));

  // ---- sidebar --------------------------------------------------------------------------------------------

  const showCrew = (model: Awaited<ReturnType<TerminalApi['crew']>>) => {
    renderSidebar(byId('crew'), model, {
      chef: (chef) => {
        const tab = tabs.findRoom('chef', chef.room);
        if (tab) activate(tab.id);
        else if (chef.closed) say(`${chef.room} is closed. Use “new chef” on its folder to open it again.`);
        else say(`${chef.room} is open in another terminal, or was not opened with “new chef”.`);
      },
      commis: (room) => void openRoom(room),
      redrawn: markRows,
    });
    byId('badge').textContent = String(model.badge);
    byId('badge').hidden = model.badge === 0;
    byId('badge').title = `${model.badge} need you`;
    markRows();
  };
  api.onCrew(showCrew);
  // Not awaited: a crew that cannot be read must not keep the shell from opening.
  void api.crew().then(showCrew, (err: Error) => say(`Could not read the crew: ${err.message}`));

  let width = settings.sidebarWidth;
  const setWidth = (px: number) => {
    width = clampSidebar(px, window.innerWidth);
    appEl.style.setProperty('--sidebar', `${width}px`);
  };
  setWidth(width);
  const drag = byId('drag');
  drag.addEventListener('pointerdown', (e) => {
    // Or the drag selects the text it passes over.
    e.preventDefault();
    drag.setPointerCapture(e.pointerId);
  });
  drag.addEventListener('pointermove', (e) => {
    if (drag.hasPointerCapture(e.pointerId)) setWidth(e.clientX);
  });
  window.addEventListener('resize', () => setWidth(width));

  // ---- look -----------------------------------------------------------------------------------------------

  const backdrop = byId('backdrop');
  const applyLook = (next: Look, initial: boolean) => {
    const before = settings;
    look = next;
    settings = next.settings;
    const root = document.documentElement.style;
    for (const [name, value] of Object.entries(look.vars)) root.setProperty(`--${name}`, value);
    root.setProperty('--pad-v', `${settings.padding.vertical}px`);
    root.setProperty('--pad-h', `${settings.padding.horizontal}px`);
    if (look.image) {
      const fit = fitStyle(settings.backgroundImageFit);
      Object.assign(backdrop.style, { backgroundImage: `url("${look.image}")`, backgroundSize: fit.size, backgroundRepeat: fit.repeat, backgroundPosition: fit.position, opacity: String(settings.backgroundImageOpacity) });
    } else backdrop.style.backgroundImage = 'none';
    if (initial || settings.sidebarWidth !== before.sidebarWidth) setWidth(settings.sidebarWidth);
    // Ctrl+plus is kept for the running window until the configured size itself changes.
    if (settings.fontSize !== before.fontSize) {
      baseSize = settings.fontSize;
      fontSize = baseSize;
    }
    for (const v of views.values()) {
      if (!v.term) continue;
      const o = v.term.term.options;
      o.fontFamily = settings.fontFamily;
      o.fontSize = fontSize;
      o.lineHeight = settings.lineHeight;
      o.cursorStyle = settings.cursorStyle;
      o.cursorBlink = settings.cursorBlink;
      o.scrollback = settings.scrollback;
      o.theme = look.xterm;
    }
    current()?.term?.fit();
  };
  applyLook(look, true);
  api.onLook((next, notices) => {
    applyLook(next, false);
    if (notices.length > 0) say(notices.join(' · '));
  });

  const toggleSidebar = () => {
    const collapsed = appEl.classList.toggle('collapsed');
    byId('collapse').textContent = collapsed ? '»' : '«';
    current()?.term?.term.focus();
  };

  // ---- find -----------------------------------------------------------------------------------------------

  const find = (back: boolean) => {
    if (findInput.value) current()?.term?.find(findInput.value, back);
  };
  const closeFind = () => {
    findbar.hidden = true;
    current()?.term?.term.focus();
  };
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') find(e.shiftKey);
    else if (e.key === 'Escape') closeFind();
  });
  byId('find-prev').addEventListener('click', () => find(true));
  byId('find-next').addEventListener('click', () => find(false));
  byId('find-close').addEventListener('click', closeFind);

  // ---- actions and keys -----------------------------------------------------------------------------------

  const setFont = (next: number) => {
    fontSize = clampFont(next);
    for (const v of views.values()) if (v.term) v.term.term.options.fontSize = fontSize;
    current()?.term?.fit();
  };

  const go = (id: number | undefined) => {
    if (id !== undefined) activate(id);
  };

  function run(action: Action): void {
    const term = current()?.term?.term;
    switch (action) {
      case 'newTab':
        return void newShell();
      case 'closeTab':
        return void (tabs.active !== undefined && closeTab(tabs.active));
      case 'nextTab':
        return go(tabs.next());
      case 'prevTab':
        return go(tabs.prev());
      case 'copy': {
        const text = term ? term.getSelection() : (window.getSelection()?.toString() ?? '');
        if (text) api.clipboardWrite(text);
        return;
      }
      case 'paste':
        return void api.clipboardRead().then((text) => term?.paste(text));
      case 'find':
        if (!term) return;
        findbar.hidden = false;
        current()?.term?.fit();
        findInput.select();
        return findInput.focus();
      case 'fontUp':
        return setFont(fontSize + 1);
      case 'fontDown':
        return setFont(fontSize - 1);
      case 'fontReset':
        return setFont(baseSize);
      case 'newChef':
        return void newChef();
      case 'toggleSidebar':
        return toggleSidebar();
      default:
        return go(tabs.at(Number(action.slice('gotoTab'.length)) - 1)?.id);
    }
  }

  // Captured before xterm sees it, so a shortcut never reaches the shell as well.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.isComposing) return;
      const binding = bindingFor(platform, { key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey });
      if (!binding || binding.native) return;
      // A text field pastes by itself. xterm's own hidden field is the terminal, not one of those.
      const field = e.target instanceof HTMLInputElement || (e.target instanceof HTMLTextAreaElement && !e.target.classList.contains('xterm-helper-textarea'));
      if (binding.action === 'paste' && (field || !current()?.term)) return;
      e.preventDefault();
      e.stopPropagation();
      run(binding.action);
    },
    true,
  );

  const wire = (id: string, action: Action, title: string) => {
    byId(id).title = `${title} (${label(platform, action)})`;
    byId(id).addEventListener('click', () => run(action));
  };
  wire('new-tab', 'newTab', 'New tab');
  wire('new-chef', 'newChef', 'New chef');
  wire('collapse', 'toggleSidebar', 'Show or hide the crew');

  // Covers the window, the sidebar and the find bar changing size.
  new ResizeObserver(() => current()?.term?.fit()).observe(viewsEl);
  await newShell();
  if (first.notices.length > 0) say(first.notices.join(' · '));
}

void main();
