// Says when the rooms may have changed: by watching the state directory, and by a poll. The poll stands in
// where watching is unreliable, and is needed anyway: a ghost and the archive countdown depend on the clock.
import { existsSync, statSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// Says when one of the files changed. It watches each file's folder and filters by name, because the config
// is written by a rename over the file, which a watch on the file itself loses. A poll of the modification time
// and size covers where watching fails, and a folder that does not exist yet.
export function watchFiles(files: string[], onChange: () => void, { pollMs = 2000, debounceMs = 150 } = {}): () => void {
  const watchers = new Map<string, FSWatcher>();
  const stamp = (f: string): string => {
    try {
      const s = statSync(f);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return 'absent';
    }
  };
  const seen = new Map(files.map((f) => [f, stamp(f)]));
  let pending: NodeJS.Timeout | undefined;
  let stopped = false;
  const fire = () => {
    if (stopped) return;
    clearTimeout(pending);
    pending = setTimeout(() => {
      // An event that changed nothing, such as the temporary file of a write, says nothing.
      let changed = false;
      for (const f of files) {
        const now = stamp(f);
        if (now !== seen.get(f)) changed = true;
        seen.set(f, now);
      }
      if (changed && !stopped) onChange();
    }, debounceMs);
  };
  const attach = () => {
    for (const dir of new Set(files.map(dirname))) {
      if (watchers.has(dir) || !existsSync(dir)) continue;
      try {
        const w = watch(dir, (_event, name) => {
          if (name === null || files.some((f) => basename(f) === String(name))) fire();
        });
        w.on('error', () => {
          w.close();
          watchers.delete(dir);
        });
        watchers.set(dir, w);
      } catch {
        // The poll tries again.
      }
    }
  };
  attach();
  const poll = setInterval(() => {
    attach();
    fire();
  }, pollMs);
  return () => {
    stopped = true;
    clearInterval(poll);
    clearTimeout(pending);
    for (const w of watchers.values()) w.close();
    watchers.clear();
  };
}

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
