// The main process: the window, one pseudo-terminal per tab, and the crew read from the state directory.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, session, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { readFileSync, statSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { basename, join, resolve } from 'node:path';
import * as pty from 'node-pty';
import { chefName } from '../../src/chef.js';
import { configFile } from '../../src/config.js';
import { crewTree } from '../../src/crew.js';
import { dirs } from '../../src/paths.js';
import { readRoom } from '../../src/rooms.js';
import { CH, type ChefOpened, type Look, type Opened, type Result, type RoomView, type Size } from './api';
import { actionArgs, cliCommand, NOT_FOUND, runCli } from './cli';
import { answerText, isClipText, isId, isLink, isRoom, isSize, isWrite } from './guard';
import { loadImage, readImageFile } from './image';
import { resolveTheme } from './kitty';
import { launchFromEnv, parseLaunch } from './launch';
import { chromeVars, windowTransparent, xtermTheme } from './look';
import { Notices, type Notice } from './notices';
import { follow, roomHeader, roomPanel } from './roomview';
import { loadSettings } from './settings';
import { ptyEnv, shellFor } from './shell';
import { findNode, sidebarModel, snapshot } from './sidebar';
import { roomUpdate, Sent } from './updates';
import { watchCrew, watchFiles } from './watcher';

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
let look: Look;
// The window is made transparent or not once, at creation.
let windowWasTransparent = false;
let themeFile: string | undefined;
let lastWarnings: string[] = [];
let startNotices: string[] = [];
const launch = parseLaunch(launchFromEnv(env));
// The command and title of the launch line belong to the first tab only.
let first: { command?: string[]; title?: string } | undefined = { ...(launch.command ? { command: launch.command } : {}), ...(launch.title ? { title: launch.title } : {}) };
let cwd = homedir();
let win: BrowserWindow | undefined;
let nextId = 1;
let stopWatching = () => {};
let stopLook = () => {};
let image: { key: string; data?: string; warning?: string } | undefined;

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

// The look from the config file and the theme. Once running, a config that cannot be read changes nothing.
function buildLook(initial: boolean): { look: Look; themeFile?: string; notices: string[] } | undefined {
  const loaded = loadSettings(env);
  if (!initial && loaded.state !== 'ok') return undefined;
  const s = loaded.settings;
  const themed = resolveTheme(s.theme, s.colors, { themesDir: join(dirs(env).config, 'themes'), home: homedir(), read: (p) => readFileSync(p, 'utf8') });
  const warnings = [...loaded.warnings, ...themed.warnings];
  const { transparent: wanted, warning } = windowTransparent(s.opacity, process.platform);
  if (initial) windowWasTransparent = wanted;
  if (warning) warnings.push(warning);
  else if (!initial && s.opacity < 1 && !windowWasTransparent) warnings.push('restart the terminal to make the window see-through');
  let data: string | undefined;
  if (s.backgroundImage) {
    let key = s.backgroundImage;
    try {
      const st = statSync(s.backgroundImage.startsWith('~/') ? join(homedir(), s.backgroundImage.slice(2)) : s.backgroundImage);
      key = `${s.backgroundImage}:${st.mtimeMs}:${st.size}`;
    } catch {
      // loadImage says why.
    }
    if (image?.key !== key) image = { key, ...loadImage(s.backgroundImage, readImageFile, homedir()) };
    data = image.data;
    if (image.warning) warnings.push(image.warning);
  }
  const built: Look = { settings: s, xterm: xtermTheme(themed.theme), vars: chromeVars(themed.theme, s.opacity, windowWasTransparent), ...(data !== undefined ? { image: data } : {}), transparent: windowWasTransparent };
  const notices = warnings.filter((w) => !lastWarnings.includes(w));
  lastWarnings = warnings;
  for (const w of warnings) process.stderr.write(`maitre: ${w}\n`);
  return { look: built, ...(themed.file !== undefined ? { themeFile: themed.file } : {}), notices };
}

function reload(): void {
  let built: ReturnType<typeof buildLook>;
  try {
    built = buildLook(false);
  } catch (err) {
    // A timer callback must not throw: keep the look the window has.
    process.stderr.write(`maitre: could not apply the new look: ${(err as Error).message}\n`);
    return;
  }
  if (!built) return;
  look = built.look;
  if (built.themeFile !== themeFile) {
    themeFile = built.themeFile;
    watchLook();
  }
  if (!look.transparent) open()?.setBackgroundColor(look.vars.bg!);
  if (sent.changed('look', look) || built.notices.length > 0) send(CH.look, look, built.notices);
}

function watchLook(): void {
  stopLook();
  stopLook = watchFiles([configFile(env), ...(themeFile !== undefined ? [themeFile] : [])], reload);
}

handle(CH.settings, () => {
  sent.changed('look', look);
  return { look, platform: process.platform, notices: startNotices, ...(process.platform === 'win32' ? { windowsBuild: Number(release().split('.')[2]) } : {}) };
});
handle(CH.crew, () => {
  const model = snapshot(env, Date.now());
  sent.changed('crew', model);
  return model;
});

handle(CH.ptyOpen, (size): Opened => {
  if (!isSize(size)) return { error: 'The window is too small for a terminal.' };
  const s = shellFor(look.settings, env, process.platform);
  const launched = first;
  const argv = launched?.command ?? [s.file, ...s.args];
  try {
    const id = start(argv, size, cwd);
    first = undefined;
    if (!launched) return { id };
    return { id, ...(launched.command ? { closeOnExit: true } : {}), title: launched.title ?? (launched.command ? basename(launched.command[0]!) : undefined) };
  } catch (err) {
    return { error: `Could not start ${argv[0]}: ${(err as Error).message}` };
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
  // An empty selection must not wipe the clipboard.
  if (isClipText(text) && text !== '') clipboard.writeText(text);
});
on(CH.linkOpen, (url) => {
  if (isLink(url)) void shell.openExternal(url);
});

function createWindow(): void {
  const built = buildLook(true)!;
  look = built.look;
  themeFile = built.themeFile;
  startNotices = built.notices;
  if (launch.cwd !== undefined) {
    const dir = resolve(launch.cwd);
    try {
      if (!statSync(dir).isDirectory()) throw new Error('not a folder');
      cwd = dir;
    } catch {
      startNotices.push(`--working-directory ${launch.cwd.slice(0, 80)} is not a folder; starting in the home folder`);
    }
  }
  for (const w of launch.warnings) startNotices.push(w);

  // macOS needs a menu for Cmd+Q, copy and paste. It has no Cmd+W or Cmd+T, which the tabs take.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
  // The page needs no permission of the browser's: camera, location and the like are all refused.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  win = new BrowserWindow({
    width: 1200,
    height: 760,
    title: 'maitre',
    // Transparent or not is fixed here; see windowTransparent.
    transparent: look.transparent,
    backgroundColor: look.transparent ? '#00000000' : look.vars.bg!,
    show: !smoke,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // The window only ever shows the app's own page.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  refresh();
  stopWatching = watchCrew(dirs(env).state, refresh);
  watchLook();
  void win.loadFile(join(__dirname, 'index.html'));
}

// Windows shows notifications only for an app with an id.
if (process.platform === 'win32') app.setAppUserModelId('dev.maitre.terminal');
void app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  stopWatching();
  stopLook();
  for (const id of shells.keys()) withShell(id, (child) => child.kill());
});
if (smoke) setTimeout(() => {
  process.stderr.write('smoke: no shell output in 20 seconds\n');
  app.exit(1);
}, 20_000);
