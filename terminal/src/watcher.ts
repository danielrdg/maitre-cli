// Says when the rooms may have changed: by watching the state directory, and by a poll. The poll stands in
// where watching is unreliable, and is needed anyway: a ghost and the archive countdown depend on the clock.
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';

export function watchCrew(stateDir: string, onChange: () => void, { pollMs = 2000, debounceMs = 100 } = {}): () => void {
  const watchers = new Map<string, FSWatcher>();
  let pending: NodeJS.Timeout | undefined;
  let stopped = false;
  // Not put off by further events: supervisors at work write all the time.
  const fire = () => {
    if (stopped) return;
    pending ??= setTimeout(() => {
      pending = undefined;
      onChange();
    }, debounceMs);
  };
  const attach = () => {
    for (const dir of [join(stateDir, 'rooms'), join(stateDir, 'talk')]) {
      if (watchers.has(dir) || !existsSync(dir)) continue;
      try {
        const w = watch(dir, fire);
        w.on('error', () => {
          w.close();
          watchers.delete(dir);
        });
        watchers.set(dir, w);
      } catch {
        // The poll covers it, and tries again.
      }
    }
  };
  attach();
  const poll = setInterval(() => {
    attach();
    fire();
  }, pollMs);
  return () => {
    // A late event from a watcher being closed must not start another timer.
    stopped = true;
    clearInterval(poll);
    clearTimeout(pending);
    for (const w of watchers.values()) w.close();
    watchers.clear();
  };
}
