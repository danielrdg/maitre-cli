// JSON files that several processes write: atomic replace and a lock file. On NTFS a rename over a file that
// another process has open fails for a moment, so both retry.
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const STALE_MS = 10_000;

export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function retry<T>(fn: () => T): T {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (err) {
      if (i >= 50 || !BUSY.has((err as NodeJS.ErrnoException).code ?? '')) throw err;
      sleepSync(20);
    }
  }
}

// undefined when the file does not exist; throws when it exists and is not JSON.
export function readJson(file: string): unknown {
  let text: string;
  try {
    text = retry(() => readFileSync(file, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
  return JSON.parse(text.replace(/^﻿/, ''));
}

export function writeJson(file: string, value: unknown, mode?: number): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode });
  try {
    retry(() => renameSync(tmp, file));
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function withLock<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (code !== 'EEXIST' && !BUSY.has(code)) throw err;
      try {
        // A writer that died holding the lock. Critical sections take milliseconds.
        if (Date.now() - statSync(lock).mtimeMs > STALE_MS) rmSync(lock, { force: true });
      } catch {
        // Released between the two calls.
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${lock}`);
      sleepSync(15);
    }
  }
  try {
    return fn();
  } finally {
    retry(() => rmSync(lock, { force: true }));
  }
}
