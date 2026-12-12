// The main process: the window, one pseudo-terminal per tab, and the crew read from the state directory.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, screen, session, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import * as pty from 'node-pty';
import { chefName } from '../../src/chef.js';
import { crewTree } from '../../src/crew.js';
import { dirs } from '../../src/paths.js';
import { readRoom } from '../../src/rooms.js';
import { CH, type ChefOpened, type Opened, type Result, type RoomView, type Settings, type Size } from './api';
import { actionArgs, cliCommand, NOT_FOUND, runCli } from './cli';
import { WINDOW, windowSize } from './layout';
import { answerText, isClipText, isId, isLink, isRoom, isSize, isWrite } from './guard';
import { COLORS } from './look';
import { Notices, type Notice } from './notices';
import { follow, roomHeader, roomPanel } from './roomview';
import { DEFAULTS, loadSettings } from './settings';
import { ptyEnv, shellFor } from './shell';
import { findNode, sidebarModel, snapshot } from './sidebar';
import { roomUpdate, Sent } from './updates';
import { watchCrew } from './watcher';

// --smoke: open, run one shell, print what it said and quit. For checking an install without a person.
const smoke = process.argv.includes('--smoke');
const env = process.env;
const shells = new Map<number, { child: pty.IPty; room?: string }>();
// The room views that are open, with where each has read its talk to.
const views = new Map<string, number>();
const sent = new Sent();
const notices = new Notices();
// Kept until clicked or closed, or they would be collected and the click lost.
const shown = new Set<Notification>();
let settings: Settings = DEFAULTS;
let win: BrowserWindow | undefined;
let nextId = 1;
let stopWatching = () => {};

const open = () => (win && !win.isDestroyed() ? win : undefined);
const send = (channel: string, ...args: unknown[]) => open()?.webContents.send(channel, ...args);
const fromPage = (e: IpcMainEvent | IpcMainInvokeEvent) => e.sender === open()?.webContents;
const handle = (channel: string, fn: (...args: unknown[]) => unknown) => ipcMain.handle(channel, (e, ...args) => (fromPage(e) ? fn(...args) : undefined));
const on = (channel: string, fn: (...args: unknown[]) => void) =>
  ipcMain.on(channel, (e, ...args) => {
    if (fromPage(e)) fn(...args);
  });

function start(argv: string[], size: Size, cwd: string, room?: string): number {
  const id = nextId++;
  const child = pty.spawn(argv[0]!, argv.slice(1), { name: 'xterm-256color', cols: size.cols, rows: size.rows, cwd, env: ptyEnv(env) });
  shells.set(id, { child, ...(room !== undefined ? { room } : {}) });
  child.onData((data) => {
    send(CH.ptyData, id, data);
    if (smoke) {
      process.stdout.write(`smoke: the shell answered (${data.length} bytes)\n`);
      app.quit();
    }
  });
  child.onExit(({ exitCode }) => {
    shells.delete(id);
    send(CH.ptyExit, id, exitCode);
  });
  return id;
}

// A shell that has just ended refuses to be written to, resized or killed on Windows.
function withShell(id: unknown, fn: (child: pty.IPty) => void): void {
  const s = isId(id) ? shells.get(id) : undefined;
  if (!s) return;
  try {
    fn(s.child);
  } catch {
    // It is gone; its exit is on the way.
  }
}

function notify(n: Notice): void {
  const w = open();
  if (smoke || !w || w.isFocused() || !Notification.isSupported()) return;
  const what = { ask: 'asks you', fail: 'failed', report: 'reported' }[n.kind];
  const note = new Notification({ title: `${n.room} ${what}`, body: n.text });
  shown.add(note);
  note.on('close', () => shown.delete(note));
  note.on('click', () => {
    shown.delete(note);
    const target = open();
    if (!target) return;
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
    send(CH.notice, n.room);
  });
  note.show();
}

// Reads the rooms again and sends the page what is different.
function refresh(): void {
  try {
    const now = Date.now();
    const tree = crewTree(env, now);
    const model = sidebarModel(tree, now);
    if (sent.changed('crew', model)) send(CH.crewChanged, model);
    for (const n of notices.update(tree)) notify(n);
    for (const [room, from] of views) {
      const rec = readRoom(room, env);
      if (!rec) continue;
      const talk = follow(room, env, from);
      views.set(room, talk.next);
      const update = roomUpdate(sent, room, roomHeader(rec, findNode(tree, room)), roomPanel(rec), talk.lines);
      if (update.header || update.panel || update.lines.length > 0) send(CH.roomUpdate, room, update);
    }
  } catch (err) {
    process.stderr.write(`maitre: could not read the crew: ${(err as Error).message}\n`);
  }
}

async function act(action: 'answer' | 'relink' | 'archive', room: unknown, text?: string): Promise<Result> {
  if (!isRoom(room)) return { ok: false, text: 'That is not a room name.' };
  const argv = cliCommand(env, process.platform);
  if (!argv) return { ok: false, text: NOT_FOUND };
  const result = await runCli(argv, actionArgs(action, room, text), ptyEnv(env));
  refresh();
  return result;
}

handle(CH.settings, () => ({ settings, platform: process.platform, colors: COLORS, ...(process.platform === 'win32' ? { windowsBuild: Number(release().split('.')[2]) } : {}) }));
handle(CH.crew, () => {
  const model = snapshot(env, Date.now());
  sent.changed('crew', model);
  return model;
});

handle(CH.ptyOpen, (size): Opened => {
  if (!isSize(size)) return { error: 'The window is too small for a terminal.' };
  const s = shellFor(settings, env, process.platform);
  try {
    return { id: start([s.file, ...s.args], size, homedir()) };
  } catch (err) {
    return { error: `Could not start ${s.file}: ${(err as Error).message}` };
  }
});
handle(CH.chefNew, async (size): Promise<ChefOpened> => {
  const w = open();
  if (!w || !isSize(size)) return null;
  const pick = await dialog.showOpenDialog(w, { title: 'Open a chef in a folder', properties: ['openDirectory'] });
  const folder = pick.filePaths[0];
  if (pick.canceled || !folder) return null;
  let room = 'chef';
  try {
    room = chefName(folder, env);
    // The room is not written yet in the first moment, so the CLI would give two tabs the same name.
    if ([...shells.values()].some((s) => s.room === room)) return { room, error: 'A chef for this folder is still starting. Try again in a moment.' };
    const argv = cliCommand(env, process.platform);
    if (!argv) return { room, error: NOT_FOUND };
    return { room, id: start([...argv, 'claude', '--room', room], size, folder, room) };
  } catch (err) {
    return { room, error: `Could not open the chef: ${(err as Error).message}` };
  }
});
on(CH.ptyWrite, (id, data) => {
  if (isWrite(data)) withShell(id, (child) => child.write(data));
});
on(CH.ptyResize, (id, size) => {
  if (isSize(size)) withShell(id, (child) => child.resize(size.cols, size.rows));
});
on(CH.ptyClose, (id) => withShell(id, (child) => child.kill()));

handle(CH.roomOpen, (room): RoomView | { error: string } => {
  if (!isRoom(room)) return { error: 'That is not a room name.' };
  try {
    const rec = readRoom(room, env);
    if (!rec) return { error: `There is no room named ${room}.` };
    const header = roomHeader(rec, findNode(crewTree(env), room));
    const panel = roomPanel(rec);
    const talk = follow(room, env, 0);
    views.set(room, talk.next);
    sent.forget(room);
    roomUpdate(sent, room, header, panel, []);
    return { header, panel, lines: talk.lines };
  } catch (err) {
    return { error: `Could not read ${room}: ${(err as Error).message}` };
  }
});
on(CH.roomClose, (room) => {
  if (!isRoom(room)) return;
  views.delete(room);
  sent.forget(room);
});
handle(CH.answer, (room, text) => {
  const answer = answerText(text);
  return answer.ok ? act('answer', room, answer.text) : answer;
});
handle(CH.relink, (room) => act('relink', room));
handle(CH.archive, (room) => act('archive', room));

handle(CH.clipRead, () => clipboard.readText());
on(CH.clipWrite, (text) => {
  if (isClipText(text)) clipboard.writeText(text);
});
on(CH.linkOpen, (url) => {
  if (isLink(url)) void shell.openExternal(url);
});

function createWindow(): void {
  const loaded = loadSettings(env);
  settings = loaded.settings;
  for (const w of loaded.warnings) process.stderr.write(`maitre: ${w}\n`);

  // macOS needs a menu for Cmd+Q, copy and paste. It has no Cmd+W or Cmd+T, which the tabs take.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
  // The page needs no permission of the browser's: camera, location and the like are all refused.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  win = new BrowserWindow({
    ...windowSize(screen.getPrimaryDisplay().workAreaSize),
    minWidth: WINDOW.minWidth,
    minHeight: WINDOW.minHeight,
    title: 'maitre',
    backgroundColor: '#14110f',
    show: !smoke,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // The window only ever shows the app's own page.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  refresh();
  stopWatching = watchCrew(dirs(env).state, refresh);
  void win.loadFile(join(__dirname, 'index.html'));
}

// Windows shows notifications only for an app with an id.
if (process.platform === 'win32') app.setAppUserModelId('dev.maitre.terminal');
void app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  stopWatching();
  for (const id of shells.keys()) withShell(id, (child) => child.kill());
});
if (smoke) setTimeout(() => {
  process.stderr.write('smoke: no shell output in 20 seconds\n');
  app.exit(1);
}, 20_000);
