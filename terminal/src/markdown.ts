// The Markdown agents write, read into a tree. No imports: it runs in the page and under node.
// The text is not trusted: what is not recognised stays text, only http and https become links, and the work
// done is in proportion to the length of the text, however it is put together.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'br' }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] };

export type Align = 'left' | 'center' | 'right' | undefined;

export type Block =
  | { t: 'heading'; level: number; c: Inline[] }
  | { t: 'para'; c: Inline[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { t: 'quote'; c: Block[] }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: 'rule' };

// Lists and quotes inside one another, however they are mixed.
export const MAX_DEPTH = 8;
const MAX_INLINE_DEPTH = 8;
// A longer paragraph is shown as it is.
const MAX_INLINE = 20_000;
const MAX_URL = 2048;
const MAX_COLUMNS = 64;

export function parse(text: string): Block[] {
  try {
    return blocks(text.split('\n'), 0);
  } catch {
    return [{ t: 'para', c: plain(text) }];
  }
}

function plain(s: string): Inline[] {
  const out: Inline[] = [];
  for (const [i, line] of s.split('\n').entries()) {
    if (i > 0) out.push({ t: 'br' });
    if (line) out.push({ t: 'text', v: line });
  }
  return out;
}

// ---- blocks ---------------------------------------------------------------------------------------------

const blank = (s: string): boolean => !/\S/.test(s);
const indentOf = (s: string): number => /^ */.exec(s)![0].length;
const FENCE = /^( {0,3})(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?=\s|$)/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;

function fenceAt(line: string): { indent: number; marks: string; lang: string } | undefined {
  const m = FENCE.exec(line);
  if (!m) return undefined;
  const info = line.slice(m[0].length).trim();
  // "```a```" on one line is code inside a paragraph.
  if (m[2]![0] === '`' && info.includes('`')) return undefined;
  return { indent: m[1]!.length, marks: m[2]!, lang: info.split(/\s/, 1)[0]! };
}

// Without the "#"s that may close it. By hand: a pattern for this backtracks on a long run.
function headingText(rest: string): string {
  const s = rest.trim();
  let end = s.length;
  while (end > 0 && s[end - 1] === '#') end--;
  return end === 0 || s[end - 1] === ' ' ? s.slice(0, end).trim() : s;
}

function delimiterRow(line: string): Align[] | undefined {
  if (!line.includes('-') || !/^[ \t|:-]+$/.test(line)) return undefined;
  const cells = splitRow(line);
  if (cells.length > MAX_COLUMNS || !cells.every((c) => /^:?-+:?$/.test(c))) return undefined;
  return cells.map((c) => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : c.startsWith(':') ? 'left' : undefined));
}

// The head and the alignment, when a table starts at line i.
function tableAt(lines: string[], i: number): { align: Align[]; head: string[] } | undefined {
  const line = lines[i]!;
  const next = lines[i + 1];
  if (next === undefined || !line.includes('|')) return undefined;
  const align = delimiterRow(next);
  if (!align) return undefined;
  const head = splitRow(line);
  return head.length === align.length ? { align, head } : undefined;
}

// Cut at each "|" that is neither escaped nor inside code.
function splitRow(line: string): string[] {
  const s = line.trim();
  const closing = backticks(s);
  const cells: string[] = [];
  let from = s.startsWith('|') ? 1 : 0;
  let i = from;
  let ended = false;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\') i += 2;
    else if (ch === '`') {
      const len = runLength(s, i);
      const close = closing(i, len);
      i = close < 0 ? i + len : close + len;
    } else {
      if (ch === '|') {
        cells.push(s.slice(from, i));
        from = i + 1;
        ended = from === s.length;
      }
      i++;
    }
  }
  if (!ended) cells.push(s.slice(from));
  return cells.map((c) => c.replaceAll('\\|', '|').trim());
}

// Whether a line ends the paragraph before it.
function interrupts(lines: string[], i: number): boolean {
  const line = lines[i]!;
  if (fenceAt(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)) return true;
  const item = ITEM.exec(line);
  // A number that only happens to start a line is not a list.
  if (item && !blank(line.slice(item[0].length)) && (!/\d/.test(item[2]!) || parseInt(item[2]!, 10) === 1)) return true;
  return tableAt(lines, i) !== undefined;
}

function blocks(lines: string[], depth: number): Block[] {
  if (depth >= MAX_DEPTH) return [{ t: 'para', c: plain(lines.join('\n')) }];
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (blank(line)) {
      i++;
      continue;
    }
    const fence = fenceAt(line);
    if (fence) {
      const code: string[] = [];
      for (i++; i < lines.length; i++) {
        const t = lines[i]!.trim();
        if (indentOf(lines[i]!) <= 3 && t.startsWith(fence.marks) && t === t[0]!.repeat(t.length)) {
          i++;
          break;
        }
        code.push(lines[i]!.slice(Math.min(fence.indent, indentOf(lines[i]!))));
      }
      out.push({ t: 'code', lang: fence.lang, text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      out.push({ t: 'heading', level: heading[1]!.length, c: inline(headingText(line.slice(heading[0].length))) });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push({ t: 'rule' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) quoted.push(lines[i++]!.replace(QUOTE, ''));
      out.push({ t: 'quote', c: blocks(quoted, depth + 1) });
      continue;
    }
    if (ITEM.test(line)) {
      i = list(lines, i, depth, out);
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|') && !blank(lines[i]!); i++) {
        const cells = splitRow(lines[i]!);
        rows.push(table.head.map((_, k) => inline(cells[k] ?? '')));
      }
      out.push({ t: 'table', align: table.align, head: table.head.map(inline), rows });
      continue;
    }
    const text = [line.trim()];
    for (i++; i < lines.length && !blank(lines[i]!) && !interrupts(lines, i); i++) text.push(lines[i]!.trim());
    out.push({ t: 'para', c: inline(text.join('\n')) });
  }
  return out;
}

// One list from line i on. An item holds the lines indented under it, read again as blocks.
function list(lines: string[], i: number, depth: number, out: Block[]): number {
  const first = ITEM.exec(lines[i]!)!;
  const ordered = /\d/.test(first[2]!);
  const items: Block[][] = [];
  let at = i;
  for (;;) {
    const m = ITEM.exec(lines[at]!)!;
    const indent = m[1]!.length;
    const offset = indent + m[2]!.length + (m[3]!.length > 4 ? 1 : Math.max(1, m[3]!.length));
    const own = [lines[at]!.slice(offset)];
    // Past the item's last line, and at the next line with something on it.
    let j = at + 1;
    let next = j;
    while (j < lines.length) {
      let k = j;
      while (k < lines.length && blank(lines[k]!)) k++;
      next = k;
      if (k === lines.length) break;
      const deeper = indentOf(lines[k]!);
      // A marker needs two more spaces to be a list inside this one; other text needs one.
      if (deeper <= indent || (deeper < indent + 2 && ITEM.test(lines[k]!))) break;
      for (; j < k; j++) own.push('');
      own.push(lines[k]!.slice(Math.min(deeper, offset)));
      j = next = k + 1;
    }
    items.push(blocks(own, depth + 1));
    const sibling = next < lines.length && !RULE.test(lines[next]!) ? ITEM.exec(lines[next]!) : null;
    if (!sibling || /\d/.test(sibling[2]!) !== ordered) {
      out.push({ t: 'list', ordered, start: ordered ? parseInt(first[2]!, 10) : 1, items });
      return j;
    }
    at = next;
  }
}

// ---- inline ---------------------------------------------------------------------------------------------

function runLength(s: string, i: number): number {
  let j = i + 1;
  while (s[j] === s[i]) j++;
  return j - i;
}

// Where the code span opened at `i` by `len` backticks closes, or -1. Each run is looked at once.
function backticks(s: string): (i: number, len: number) => number {
  const runs = new Map<number, { at: number[]; next: number }>();
  for (const m of s.matchAll(/`+/g)) {
    const found = runs.get(m[0].length);
    if (found) found.at.push(m.index);
    else runs.set(m[0].length, { at: [m.index], next: 0 });
  }
  return (i, len) => {
    const r = runs.get(len);
    if (!r) return -1;
    while (r.next < r.at.length && r.at[r.next]! <= i) r.next++;
    return r.at[r.next] ?? -1;
  };
}

function isWeb(href: string): boolean {
  try {
    const { protocol } = new URL(href);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

// What follows "](" : the address, an optional title, and ")".
function destination(s: string, from: number): { href: string; end: number } | undefined {
  let open = 0;
  for (let i = from; i < s.length && i - from <= MAX_URL; i++) {
    if (s[i] === '(') open++;
    else if (s[i] === ')') {
      if (open-- > 0) continue;
      const m = /^(\S*)(?:\s+(?:"[^"]*"|'[^']*'))?$/.exec(s.slice(from, i).trim());
      return m ? { href: m[1]!.replace(/^<|>$/g, ''), end: i + 1 } : undefined;
    }
  }
  return undefined;
}

interface Piece {
  n: Inline;
  // How deep the node goes.
  d: number;
}

interface Opener {
  ch: string;
  len: number;
  // Its place in the pieces.
  at: number;
  // The deepest piece after it and before the next opener.
  d: number;
}

const SPACE = /\s/;
const PUNCT = /[\p{P}\p{S}]/u;

const unlinked = (nodes: Inline[]): Inline[] => nodes.flatMap((n): Inline[] => (n.t === 'link' ? unlinked(n.c) : n.t === 'strong' || n.t === 'em' || n.t === 'del' ? [{ t: n.t, c: unlinked(n.c) }] : [n]));

// Text nodes side by side become one.
function joined(pieces: Piece[]): Inline[] {
  const out: Inline[] = [];
  let text: string[] = [];
  const flush = () => {
    const v = text.join('');
    if (v) out.push({ t: 'text', v });
    text = [];
  };
  for (const { n } of pieces) {
    if (n.t === 'text') text.push(n.v);
    else {
      flush();
      out.push(n);
    }
  }
  flush();
  return out;
}

// One pass from left to right. Marks wait on a stack for the one that closes them.
function inline(s: string): Inline[] {
  if (s.length > MAX_INLINE) return plain(s);
  const out: Piece[] = [];
  const openers: Opener[] = [];
  // For each kind of mark, the openers below this one were already searched in vain.
  const bottom: Record<string, number> = { '*': 0, _: 0, '~': 0 };
  const brackets: { at: number; from: number; openers: number }[] = [];
  const closing = backticks(s);

  const push = (n: Inline, d = 0) => {
    out.push({ n, d });
    const top = openers[openers.length - 1];
    if (top && d > top.d) top.d = d;
  };
  const literal = (v: string) => push({ t: 'text', v });
  // Forgets the openers from `length` up; their marks stay as text.
  const drop = (length: number) => {
    while (openers.length > length) {
      const gone = openers.pop()!;
      const top = openers[openers.length - 1];
      if (top && gone.d > top.d) top.d = gone.d;
    }
    for (const k in bottom) bottom[k] = Math.min(bottom[k]!, length);
  };

  const marks = (ch: string, i: number, len: number) => {
    const before = i > 0 ? s[i - 1]! : ' ';
    const after = s[i + len] ?? ' ';
    const left = !SPACE.test(after) && (!PUNCT.test(after) || SPACE.test(before) || PUNCT.test(before));
    const right = !SPACE.test(before) && (!PUNCT.test(before) || SPACE.test(after) || PUNCT.test(after));
    // "_" works only at the edge of a word, so that snake_case stays as it is.
    const canOpen = ch === '_' ? left && (!right || PUNCT.test(before)) : left;
    const canClose = ch === '_' ? right && (!left || PUNCT.test(after)) : right;
    // A single "~" means "about".
    const least = ch === '~' ? 2 : 1;
    let rest = len;
    while (canClose && rest >= least) {
      let k = openers.length - 1;
      while (k >= bottom[ch]! && openers[k]!.ch !== ch) k--;
      if (k < bottom[ch]!) {
        bottom[ch] = openers.length;
        break;
      }
      drop(k + 1);
      const opener = openers[k]!;
      const d = opener.d + 1;
      if (d > MAX_INLINE_DEPTH || opener.len < least) {
        drop(k);
        break;
      }
      const use = ch === '~' || (opener.len >= 2 && rest >= 2) ? 2 : 1;
      const inner = joined(out.splice(opener.at + 1));
      opener.len -= use;
      rest -= use;
      opener.d = 0;
      if (opener.len === 0) {
        out.pop();
        drop(k);
      } else {
        out[opener.at] = { n: { t: 'text', v: ch.repeat(opener.len) }, d: 0 };
      }
      push({ t: ch === '~' ? 'del' : use === 2 ? 'strong' : 'em', c: inner }, d);
    }
    if (rest === 0) return;
    literal(ch.repeat(rest));
    if (canOpen && rest >= least) openers.push({ ch, len: rest, at: out.length - 1, d: 0 });
  };

  // The "]" at i. Returns where to go on, or undefined when it closes nothing.
  const link = (i: number): number | undefined => {
    const open = brackets.pop();
    if (!open || s[i + 1] !== '(') return undefined;
    const to = destination(s, i + 2);
    if (!to) return undefined;
    drop(open.openers);
    const inside = out.splice(open.at);
    const deep = inside.reduce((a, p) => Math.max(a, p.d), 0) + 1;
    if (!isWeb(to.href) || deep > MAX_INLINE_DEPTH) {
      literal(s.slice(open.from, to.end));
      return to.end;
    }
    // The first piece is the "[" itself.
    const inner = unlinked(joined(inside.slice(1)));
    push({ t: 'link', href: to.href, c: inner.length > 0 ? inner : [{ t: 'text', v: to.href }] }, deep);
    // No link inside a link.
    brackets.length = 0;
    return to.end;
  };

  const word = /[^\\`*_~[\]!<h\n]+/y;
  const autolink = /<(https?:\/\/[^\s<>]{1,2048})>/y;
  const bare = /https?:\/\/[^\s<>`]+/y;
  const bareInBrackets = /https?:\/\/[^\s<>`[\]]+/y;

  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    word.lastIndex = i;
    const run = word.exec(s);
    if (run) {
      literal(run[0]);
      i = word.lastIndex;
    } else if (ch === '\n') {
      push({ t: 'br' });
      i++;
    } else if (ch === '\\') {
      const next = s[i + 1];
      if (next === '\n') {
        i++;
      } else if (next !== undefined && /[!-/:-@[-`{-~]/.test(next)) {
        literal(next);
        i += 2;
      } else {
        literal(ch);
        i++;
      }
    } else if (ch === '`') {
      const len = runLength(s, i);
      const close = closing(i, len);
      if (close < 0) {
        literal(s.slice(i, i + len));
        i += len;
      } else {
        let v = s.slice(i + len, close).replaceAll('\n', ' ');
        if (v.startsWith(' ') && v.endsWith(' ') && v.trim()) v = v.slice(1, -1);
        push({ t: 'code', v });
        i = close + len;
      }
    } else if (ch === '*' || ch === '_' || ch === '~') {
      const len = runLength(s, i);
      marks(ch, i, len);
      i += len;
    } else if (ch === '[' || (ch === '!' && s[i + 1] === '[')) {
      // An image is a link to it: nothing is loaded.
      const size = ch === '!' ? 2 : 1;
      brackets.push({ at: out.length, from: i, openers: openers.length });
      literal(s.slice(i, i + size));
      i += size;
    } else if (ch === ']') {
      const end = link(i);
      if (end === undefined) literal(ch);
      i = end ?? i + 1;
    } else if (ch === '<') {
      autolink.lastIndex = i;
      const m = autolink.exec(s);
      if (m && isWeb(m[1]!)) {
        push({ t: 'link', href: m[1]!, c: [{ t: 'text', v: m[1]! }] }, 1);
        i = autolink.lastIndex;
      } else {
        literal(ch);
        i++;
      }
    } else if (ch === 'h') {
      const re = brackets.length > 0 ? bareInBrackets : bare;
      re.lastIndex = i;
      const m = i > 0 && /[\p{L}\p{N}]/u.test(s[i - 1]!) ? null : re.exec(s);
      if (!m) {
        literal(ch);
        i++;
        continue;
      }
      const url = trimUrl(m[0]);
      if (isWeb(url)) push({ t: 'link', href: url, c: [{ t: 'text', v: url }] }, 1);
      else literal(url);
      i += url.length;
    } else {
      literal(ch);
      i++;
    }
  }
  return joined(out);
}

// Punctuation that ends a sentence, or closes a bracket around the address, is not part of it.
function trimUrl(url: string): string {
  let extra = 0;
  for (const c of url) extra += c === ')' ? 1 : c === '(' ? -1 : 0;
  let end = url.length;
  for (; end > 0; end--) {
    const c = url[end - 1]!;
    if (c === ')' && extra > 0) extra--;
    else if (!'.,:;!?\'"*_~'.includes(c)) break;
  }
  return url.slice(0, end);
}
