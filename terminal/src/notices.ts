// When a commis asks, fails or reports: each event once. What changes is told by the key the CLI itself uses to
// tell a chef each thing once.
import { newsKey, type Tree } from '../../src/crew.js';
import { clean, clip } from '../../src/theme.js';

export interface Notice {
  room: string;
  kind: 'ask' | 'fail' | 'report';
  text: string;
}

export class Notices {
  private keys = new Map<string, string | undefined>();
  private started = false;

  // The first tree is what was already there when the app opened: it is recorded and not announced.
  update(tree: Tree): Notice[] {
    const out: Notice[] = [];
    const keys = new Map<string, string | undefined>();
    for (const { rec } of [...tree.chefs.flatMap((c) => c.children), ...tree.orphans]) {
      const key = newsKey(rec);
      keys.set(rec.room, key);
      if (!this.started || key === undefined || key === this.keys.get(rec.room)) continue;
      const kind = key.startsWith('ask:') ? 'ask' : key.startsWith('fail:') ? 'fail' : 'report';
      const text = kind === 'ask' ? rec.question! : kind === 'fail' ? rec.failure!.text : rec.report!.text;
      out.push({ room: rec.room, kind, text: clip(clean(text), 200, { color: 'none', unicode: true }) });
    }
    this.keys = keys;
    this.started = true;
    return out;
  }
}
