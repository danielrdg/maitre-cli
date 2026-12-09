import { parseArgs } from 'node:util';

export class Usage extends Error {}

export function parse<T extends Record<string, { type: 'string' | 'boolean' }>>(args: string[], options: T, positionals: number) {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (err) {
    throw new Usage((err as Error).message);
  }
  if (parsed.positionals.length !== positionals) throw new Usage(`expected ${positionals} argument${positionals === 1 ? '' : 's'}`);
  return parsed;
}
