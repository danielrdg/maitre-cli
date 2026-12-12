// Which tabs are open and which one is in front. No imports: it runs in the page.
export type TabKind = 'shell' | 'chef' | 'room';

export interface Tab {
  id: number;
  kind: TabKind;
  title: string;
  room?: string;
}

// A title comes from whatever runs in the tab: no escape codes, control or direction characters.
export function cleanTitle(s: string): string {
  return s
    .replace(/\x1b(\[[0-?]*[ -\/]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\)?|.)?/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f‪-‮⁦-⁩]/g, '')
    .trim()
    .slice(0, 200);
}

// What the tab says: a chef's title is told apart by its room.
export const tabLabel = (tab: Tab): string => (tab.kind === 'chef' && tab.title !== tab.room ? `${tab.room} · ${tab.title}` : tab.title);

export class TabList {
  readonly tabs: Tab[] = [];
  active: number | undefined;
  private lastId = 0;

  add(kind: TabKind, title: string, room?: string): Tab {
    const tab: Tab = { id: ++this.lastId, kind, title: cleanTitle(title) || kind, ...(room !== undefined ? { room } : {}) };
    this.tabs.push(tab);
    this.active = tab.id;
    return tab;
  }

  get(id: number | undefined): Tab | undefined {
    return this.tabs.find((t) => t.id === id);
  }

  activate(id: number): void {
    if (this.get(id)) this.active = id;
  }

  // Returns the tab to show next, or undefined when none is left.
  close(id: number): number | undefined {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return this.active;
    this.tabs.splice(i, 1);
    if (this.active === id) this.active = (this.tabs[i] ?? this.tabs[i - 1])?.id;
    return this.active;
  }

  private step(by: number): number | undefined {
    const n = this.tabs.length;
    const i = this.tabs.findIndex((t) => t.id === this.active);
    return this.tabs[(i + by + n) % n]?.id;
  }

  next(): number | undefined {
    return this.step(1);
  }

  prev(): number | undefined {
    return this.step(-1);
  }

  at(index: number): Tab | undefined {
    return this.tabs[index];
  }

  findRoom(kind: TabKind, room: string): Tab | undefined {
    return this.tabs.find((t) => t.kind === kind && t.room === room);
  }

  setTitle(id: number, title: string): void {
    const tab = this.get(id);
    if (tab) tab.title = cleanTitle(title) || tab.kind;
  }
}
