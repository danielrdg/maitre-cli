// The one background image, as a data: URL. The file is untrusted: it is taken for an image only by its first
// bytes, not by its name. No electron and no DOM.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_IMAGE = 20 * 1024 * 1024;

export function imageData(buf: Buffer): string | undefined {
  if (buf.length > MAX_IMAGE) return undefined;
  const is = (at: number, bytes: number[]) => bytes.every((b, i) => buf[at + i] === b);
  const type = is(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? 'png' : is(0, [0xff, 0xd8, 0xff]) ? 'jpeg' : is(0, [0x52, 0x49, 0x46, 0x46]) && is(8, [0x57, 0x45, 0x42, 0x50]) ? 'webp' : undefined;
  return type === undefined ? undefined : `data:image/${type};base64,${buf.toString('base64')}`;
}

// Reads the file, refusing a big one before it is read.
export function readImageFile(path: string): Buffer {
  if (statSync(path).size > MAX_IMAGE) throw new Error('larger than 20 MB');
  return readFileSync(path);
}

export function loadImage(path: string, read: (path: string) => Buffer, home: string): { data?: string; warning?: string } {
  const file = path.startsWith('~/') ? join(home, path.slice(2)) : path;
  try {
    const data = imageData(read(file));
    return data === undefined ? { warning: `terminal.backgroundImage ${file}: not a png, jpg or webp image (or over 20 MB); ignored` } : { data };
  } catch (err) {
    return { warning: `terminal.backgroundImage ${file}: could not be read (${(err as Error).message}); ignored` };
  }
}
