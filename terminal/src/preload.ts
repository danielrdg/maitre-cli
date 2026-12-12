// The bridge between the page and the main process.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CH, type TerminalApi } from './api';

// The page is given the values, never the event.
const on = <A extends unknown[]>(channel: string, listener: (...args: A) => void): void => void ipcRenderer.on(channel, (_e: IpcRendererEvent, ...args: unknown[]) => listener(...(args as A)));

const api: TerminalApi = {
  settings: () => ipcRenderer.invoke(CH.settings),
  crew: () => ipcRenderer.invoke(CH.crew),
  onCrew: (listener) => on(CH.crewChanged, listener),
  onLook: (listener) => on(CH.look, listener),
  open: (size) => ipcRenderer.invoke(CH.ptyOpen, size),
  newChef: (size) => ipcRenderer.invoke(CH.chefNew, size),
  write: (id, data) => ipcRenderer.send(CH.ptyWrite, id, data),
  resize: (id, size) => ipcRenderer.send(CH.ptyResize, id, size),
  close: (id) => ipcRenderer.send(CH.ptyClose, id),
  onData: (listener) => on(CH.ptyData, listener),
  onExit: (listener) => on(CH.ptyExit, listener),
  openRoom: (room) => ipcRenderer.invoke(CH.roomOpen, room),
  closeRoom: (room) => ipcRenderer.send(CH.roomClose, room),
  onRoom: (listener) => on(CH.roomUpdate, listener),
  answer: (room, text) => ipcRenderer.invoke(CH.answer, room, text),
  relink: (room) => ipcRenderer.invoke(CH.relink, room),
  archive: (room) => ipcRenderer.invoke(CH.archive, room),
  clipboardRead: () => ipcRenderer.invoke(CH.clipRead),
  clipboardWrite: (text) => ipcRenderer.send(CH.clipWrite, text),
  openLink: (url) => ipcRenderer.send(CH.linkOpen, url),
  onNotice: (listener) => on(CH.notice, listener),
};
contextBridge.exposeInMainWorld('maitre', api);
