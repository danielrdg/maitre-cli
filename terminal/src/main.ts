// The main process: the window, and one pseudo-terminal per tab.
import { app, BrowserWindow, ipcMain } from 'electron';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as pty from 'node-pty';
import { defaultShell } from './shell';

// --smoke: open, run one shell, print what it said and quit. For checking an install without a person.
const smoke = process.argv.includes('--smoke');
const shells = new Map<number, pty.IPty>();
let nextId = 1;

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 760,
    title: 'maitre',
    backgroundColor: '#14110f',
    show: !smoke,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  void win.loadFile(join(__dirname, 'index.html'));

  ipcMain.handle('pty:open', (_e, size: { cols: number; rows: number }) => {
    const id = nextId++;
    const shell = defaultShell(process.env, process.platform);
    const child = pty.spawn(shell.file, shell.args, { name: 'xterm-256color', cols: size.cols, rows: size.rows, cwd: homedir(), env: { ...process.env, TERM_PROGRAM: 'maitre' } as Record<string, string> });
    shells.set(id, child);
    child.onData((data) => {
      if (!win.isDestroyed()) win.webContents.send('pty:data', id, data);
      if (smoke) {
        process.stdout.write(`smoke: the shell answered (${data.length} bytes)\n`);
        app.quit();
      }
    });
    child.onExit(({ exitCode }) => {
      shells.delete(id);
      if (!win.isDestroyed()) win.webContents.send('pty:exit', id, exitCode);
    });
    return id;
  });
  ipcMain.on('pty:write', (_e, id: number, data: string) => shells.get(id)?.write(data));
  ipcMain.on('pty:resize', (_e, id: number, size: { cols: number; rows: number }) => shells.get(id)?.resize(Math.max(2, size.cols), Math.max(1, size.rows)));
  ipcMain.on('pty:close', (_e, id: number) => shells.get(id)?.kill());
}

void app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  for (const child of shells.values()) child.kill();
});
if (smoke) setTimeout(() => {
  process.stderr.write('smoke: no shell output in 20 seconds\n');
  app.exit(1);
}, 20_000);
