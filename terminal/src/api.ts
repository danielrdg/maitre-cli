// What the page may ask of the main process. The page has no Node: everything goes through this.
// This file imports nothing, so the sandboxed preload script and the page can both take from it.
export const CH = {
  settings: 'app:settings',
  crew: 'crew:get',
  crewChanged: 'crew:changed',
  ptyOpen: 'pty:open',
  ptyWrite: 'pty:write',
  ptyResize: 'pty:resize',
  ptyClose: 'pty:close',
  ptyData: 'pty:data',
  ptyExit: 'pty:exit',
  chefNew: 'chef:new',
  roomOpen: 'room:open',
  roomClose: 'room:close',
  roomUpdate: 'room:update',
  answer: 'crew:answer',
  relink: 'crew:relink',
  archive: 'crew:archive',
  clipRead: 'clip:read',
  clipWrite: 'clip:write',
  linkOpen: 'link:open',
  notice: 'notice:open',
  look: 'app:look',
} as const;

import type { Theme } from './themes';

export interface Size {
  cols: number;
  rows: number;
}

export interface Settings {
  fontFamily: string;
  fontSize: number;
  sidebarWidth: number;
  lineHeight: number;
  padding: { vertical: number; horizontal: number };
  cursorStyle: 'block' | 'bar' | 'underline';
  cursorBlink: boolean;
  copyOnSelect: boolean;
  scrollback: number;
  theme: string;
  colors: Partial<Theme>;
  opacity: number;
  backgroundImage?: string;
  backgroundImageOpacity: number;
  backgroundImageFit: 'cover' | 'contain' | 'tile' | 'center';
  shell?: string;
  shellArgs?: string[];
}

// Everything the page needs to look as configured, and what changes when the config file does.
export interface Look {
  settings: Settings;
  // The terminal's colours, for xterm.
  xterm: Record<string, string>;
  // CSS variables for the chrome and the CLI's tones.
  vars: Record<string, string>;
  // The background image as a data: URL, when there is one.
  image?: string;
  // The window was created see-through.
  transparent: boolean;
}

export interface PageSettings {
  look: Look;
  // process.platform of the machine, for the keymap.
  platform: string;
  // xterm handles a resize under ConPTY by the build of Windows.
  windowsBuild?: number;
  // What was wrong with the config or the theme at start.
  notices: string[];
}

interface Item {
  room: string;
  mark: string;
  color: string;
  name: string;
  detail: string;
  cost: string;
  needsYou: boolean;
}

export interface CommisItem extends Item {
  kind: 'commis';
  // The CLI's state, which says the group.
  state: string;
  station: string;
  model: string;
}

export interface ChefItem extends Item {
  kind: 'chef';
  // Its Claude session is not running.
  closed: boolean;
  // How many open commis it has.
  crew: number;
  // Only the groups that hold something.
  groups: CommisGroup[];
}

export type GroupKey = 'needs' | 'working' | 'queued' | 'finished';

export interface CommisGroup {
  key: GroupKey;
  label: string;
  items: CommisItem[];
}

export interface SidebarModel {
  chefs: ChefItem[];
  orphans: CommisItem[];
  // How many commis need the user.
  badge: number;
}

export interface RoomHeader {
  room: string;
  mark: string;
  color: string;
  detail: string;
  repo: string;
  branch: string;
  account: string;
  costs: { station: string; cost: string }[];
  total: string;
  archived: boolean;
}

export interface RoomPanel {
  kind: 'ask' | 'failed' | 'report' | 'none';
  text: string;
}

export interface TalkItem {
  time: string;
  role: string;
  color: string;
  model: string;
  kind: 'say' | 'tool' | 'pass';
  text: string;
}

export interface RoomView {
  header: RoomHeader;
  panel: RoomPanel;
  lines: TalkItem[];
}

export interface RoomUpdate {
  header?: RoomHeader;
  panel?: RoomPanel;
  // Only the talk lines that are new.
  lines: TalkItem[];
}

export interface Result {
  ok: boolean;
  text: string;
}

// A command given on the launch line runs in the first tab, which closes when it ends.
export type Opened = { id: number; closeOnExit?: boolean; title?: string } | { error: string };
// null: the folder picker was cancelled.
export type ChefOpened = { id: number; room: string } | { error: string; room: string } | null;

export interface TerminalApi {
  settings(): Promise<PageSettings>;
  crew(): Promise<SidebarModel>;
  onCrew(listener: (model: SidebarModel) => void): void;
  // The config file or the theme file changed. `notices` is what is new.
  onLook(listener: (look: Look, notices: string[]) => void): void;

  // Starts a shell and returns its id.
  open(size: Size): Promise<Opened>;
  // Asks for a folder and starts `maitre-cli claude` there.
  newChef(size: Size): Promise<ChefOpened>;
  write(id: number, data: string): void;
  resize(id: number, size: Size): void;
  close(id: number): void;
  onData(listener: (id: number, data: string) => void): void;
  onExit(listener: (id: number, code: number) => void): void;

  openRoom(room: string): Promise<RoomView | { error: string }>;
  closeRoom(room: string): void;
  onRoom(listener: (room: string, update: RoomUpdate) => void): void;
  answer(room: string, text: string): Promise<Result>;
  relink(room: string): Promise<Result>;
  archive(room: string): Promise<Result>;

  clipboardRead(): Promise<string>;
  clipboardWrite(text: string): void;
  openLink(url: string): void;
  // A notification about this room was clicked.
  onNotice(listener: (room: string) => void): void;
}
