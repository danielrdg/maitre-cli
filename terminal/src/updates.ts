// Send only what changed: a page that is redrawn every poll loses what the user is typing and selecting.
import type { RoomHeader, RoomPanel, RoomUpdate, TalkItem } from './api';

export class Sent {
  private last = new Map<string, string>();

  // True, and remembered, when the value differs from the last one sent under this key.
  changed(key: string, value: unknown): boolean {
    const json = JSON.stringify(value);
    if (this.last.get(key) === json) return false;
    this.last.set(key, json);
    return true;
  }

  forget(room: string): void {
    this.last.delete(`header:${room}`);
    this.last.delete(`panel:${room}`);
  }
}

export function roomUpdate(sent: Sent, room: string, header: RoomHeader, panel: RoomPanel, lines: TalkItem[]): RoomUpdate {
  return {
    ...(sent.changed(`header:${room}`, header) ? { header } : {}),
    ...(sent.changed(`panel:${room}`, panel) ? { panel } : {}),
    lines,
  };
}
