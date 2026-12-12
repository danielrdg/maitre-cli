// Checks on every message from the page. The page shows untrusted text, so nothing it sends is taken on trust.
import { MAX_TEXT } from '../../src/crew.js';
import { validName } from '../../src/names.js';
import type { Result, Size } from './api';

const MB = 1024 * 1024;
const count = (v: unknown, min: number, max: number): boolean => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export const isSize = (v: unknown): v is Size => typeof v === 'object' && v !== null && count((v as Size).cols, 2, 1000) && count((v as Size).rows, 1, 500);
export const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
export const isWrite = (v: unknown): v is string => typeof v === 'string' && v.length <= MB;
export const isClipText = isWrite;
export const isRoom = (v: unknown): v is string => typeof v === 'string' && validName(v);

export function answerText(v: unknown): Result {
  const text = typeof v === 'string' ? v.trim() : '';
  if (!text) return { ok: false, text: 'Type an answer first.' };
  if (text.length > MAX_TEXT) return { ok: false, text: `The answer is too long: ${text.length} characters, and the limit is ${MAX_TEXT}.` };
  if (text.includes('\0')) return { ok: false, text: 'The answer holds a character that cannot be sent.' };
  return { ok: true, text };
}

// Only web pages are handed to the system: a file: or custom scheme could start a program.
export function isLink(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 8192) return false;
  try {
    const { protocol } = new URL(v);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
