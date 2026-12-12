// The bridge between the page and the main process.
import { contextBridge, ipcRenderer } from 'electron';
import type { TerminalApi } from './api';

const api: TerminalApi = {
  open: (size) => ipcRenderer.invoke('pty:open', size),
  write: (id, data) => ipcRenderer.send('pty:write', id, data),
  resize: (id, size) => ipcRenderer.send('pty:resize', id, size),
  close: (id) => ipcRenderer.send('pty:close', id),
  onData: (listener) => void ipcRenderer.on('pty:data', (_e, id: number, data: string) => listener(id, data)),
  onExit: (listener) => void ipcRenderer.on('pty:exit', (_e, id: number, code: number) => listener(id, code)),
};
contextBridge.exposeInMainWorld('maitre', api);
