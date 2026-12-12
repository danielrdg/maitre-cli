// Stand-ins for Electron and node-pty, so the built main process can be required and driven by a test.
import Module from 'node:module';
import { join } from 'node:path';

export type Handler = (e: { sender: unknown }, ...args: unknown[]) => unknown;

export function stubElectron() {
  const handlers = new Map<string, Handler>();
  const quitting: (() => void)[] = [];
  const sent: unknown[][] = [];
  const opened: string[] = [];
  const written: string[] = [];
  const spawned: { file: string; args: string[]; cwd: string }[] = [];
  const windows: Record<string, unknown>[] = [];
  let data: (d: string) => void = () => {};

  const webContents = { send: (...args: unknown[]) => sent.push(args), setWindowOpenHandler: () => {}, on: () => {} };
  class BrowserWindow {
    webContents = webContents;
    constructor(options: Record<string, unknown>) {
      windows.push(options);
    }
    isDestroyed = () => false;
    isFocused = () => true;
    loadFile = async () => {};
    setBackgroundColor = () => {};
  }
  const register = (channel: string, fn: Handler) => handlers.set(channel, fn);
  const electron = {
    app: { whenReady: async () => {}, on: (name: string, fn: () => void) => name === 'before-quit' && quitting.push(fn), quit: () => {}, setAppUserModelId: () => {} },
    BrowserWindow,
    ipcMain: { handle: register, on: register },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => null },
    session: { defaultSession: { setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {} } },
    shell: { openExternal: async (url: string) => opened.push(url) },
    clipboard: { readText: () => 'clip', writeText: () => {} },
    dialog: {},
    Notification: { isSupported: () => false },
  };
  const nodePty = {
    spawn: (file: string, args: string[], options: { cwd: string }) => {
      spawned.push({ file, args, cwd: options.cwd });
      return { onData: (fn: (d: string) => void) => (data = fn), onExit: () => {}, write: (d: string) => written.push(d), resize: () => {}, kill: () => {} };
    },
  };

  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const load = loader._load;
  loader._load = function (request, ...rest) {
    if (request === 'electron') return electron;
    if (request === 'node-pty') return nodePty;
    return load.call(this, request, ...rest);
  };
  return {
    handlers,
    sent,
    opened,
    written,
    spawned,
    windows,
    webContents,
    emit: (d: string) => data(d),
    // The built main process; its window is made a moment later.
    start: () => require(join(__dirname, '..', 'main.cjs')),
    page: (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: webContents }, ...args),
    stop: () => {
      loader._load = load;
      for (const stop of quitting) stop();
    },
  };
}
