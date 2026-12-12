// Pins the CSS rules the layout relies on. A test cannot see a layout, so this one reads page.css, finds the
// rules that reach a tab and checks the declarations that keep it on one line.
// The matcher knows only what page.css uses: type, #id, .class, [role=..], descendant and child combinators,
// :is() and pseudo-classes (which "may match"). A rule with + or ~ never matches: extend it if one is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface El {
  tag: string;
  id?: string;
  classes: string[];
  role?: string;
}
interface Rule {
  selectors: string[];
  decls: Map<string, string>;
}

const css = readFileSync(join(__dirname, '..', '..', 'src', 'page.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const splitTop = (s: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  return [...parts, cur.trim()].filter(Boolean);
};

const rules: Rule[] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: splitTop(m[1]!),
  decls: new Map(m[2]!.split(';').flatMap((d) => (d.includes(':') ? [[d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()] as [string, string]] : []))),
}));

// :is(a, b) becomes one selector per alternative.
function expand(sel: string): string[] {
  const m = /:is\(([^()]*)\)/.exec(sel);
  if (!m) return [sel];
  return splitTop(m[1]!).flatMap((alt) => expand(sel.slice(0, m.index) + alt + sel.slice(m.index + m[0].length)));
}

function compoundMatches(compound: string, el: El): boolean {
  const c = compound.replace(/:not\([^()]*\)/g, '');
  if (c.includes('::') || (c.includes(':root') && el.tag !== 'html')) return false;
  const bare = c.replace(/:[a-z-]+/g, '');
  for (const m of bare.matchAll(/([#.]?)([\w-]+|\*)|\[([\w-]+)(?:=([^\]]*))?\]/g)) {
    if (m[3] !== undefined) {
      if (m[3] !== 'role' || (m[4] !== undefined && el.role !== m[4]) || el.role === undefined) return false;
    } else if (m[1] === '#') {
      if (el.id !== m[2]) return false;
    } else if (m[1] === '.') {
      if (!el.classes.includes(m[2]!)) return false;
    } else if (m[2] !== '*' && el.tag !== m[2]) return false;
  }
  return true;
}

// chain[0] is the element, the rest its ancestors, nearest first.
function matches(selector: string, chain: El[]): boolean {
  const tokens = selector.replace(/\s*>\s*/g, ' > ').split(/\s+/);
  if (tokens.some((t) => t === '+' || t === '~')) return false;
  const walk = (end: number, at: number): boolean => {
    if (!compoundMatches(tokens[end]!, chain[at]!)) return false;
    if (end === 0) return true;
    const child = tokens[end - 1] === '>';
    const prev = child ? end - 2 : end - 1;
    for (let up = at + 1; up < chain.length; up++) {
      if (walk(prev, up)) return true;
      if (child) return false;
    }
    return false;
  };
  return walk(tokens.length - 1, 0);
}

const reaching = (chain: El[]): string[] =>
  rules.flatMap((r) => r.selectors.flatMap(expand).filter((s) => matches(s, chain)));

const body: El[] = [{ tag: 'body', classes: [] }, { tag: 'html', classes: [] }];
const page: El[] = [{ tag: 'div', id: 'app', classes: [] }, ...body];
const main: El[] = [{ tag: 'main', classes: [] }, ...page];
const nav: El[] = [{ tag: 'nav', classes: [] }, ...main];
const strip: El[] = [{ tag: 'div', id: 'tabs', classes: [], role: 'tablist' }, ...nav];
const tab = (kind: string, current: boolean): El[] => [{ tag: 'div', classes: ['tab', kind, ...(current ? ['current'] : [])], role: 'tab' }, ...strip];

const decl = (selector: string, prop: string): string | undefined => rules.find((r) => r.selectors.includes(selector) && r.decls.has(prop))?.decls.get(prop);

test('only rules about a tab reach a tab, and every kind of tab gets the same ones', () => {
  for (const current of [false, true]) {
    const sets = ['shell', 'chef', 'room'].map((kind) => {
      const found = reaching(tab(kind, current));
      for (const s of found) assert.match(s, /\.tab\b/, `the rule "${s}" matches a div.tab.${kind}, which is not what it is for`);
      return [...new Set(found)].sort();
    });
    assert.deepEqual(sets[1], sets[0]);
    assert.deepEqual(sets[2], sets[0]);
  }
});

test('a tab is one line: the strip and the tab never wrap, the title shrinks, the close button stays', () => {
  for (const s of ['nav', '#tabs', '.tab']) assert.equal(decl(s, 'flex-wrap'), 'nowrap', s);
  assert.equal(decl('.tab', 'white-space'), 'nowrap');
  assert.ok(decl('.tab', 'height'), 'a tab has one height');
  assert.equal(decl('.tab .label', 'min-width'), '0');
  assert.equal(decl('.tab .label', 'text-overflow'), 'ellipsis');
  assert.equal(decl('.tab .label', 'white-space'), 'nowrap');
  assert.equal(decl('.tab .close', 'flex'), 'none');
});

test('what the room view puts on its header does not reach the markdown of the column', () => {
  const h2: El[] = [
    { tag: 'h2', classes: [] },
    { tag: 'div', classes: ['md'] },
    { tag: 'div', classes: ['scroll'] },
    { tag: 'div', classes: ['view', 'room-view'] },
    { tag: 'div', id: 'views', classes: [] },
    ...main,
  ];
  for (const s of reaching(h2)) {
    const r = rules.find((x) => x.selectors.flatMap(expand).includes(s))!;
    assert.ok(!r.decls.has('max-width') && !r.decls.has('flex'), `the rule "${s}" would size a heading of the column`);
  }
});

test('the chain that keeps the action buttons inside the window is in place', () => {
  for (const s of ['main', '#views', '.scroll']) assert.equal(decl(s, 'min-height'), '0', s);
  for (const s of ['.dock', '.room-view > header']) assert.equal(decl(s, 'flex'), 'none', s);
});
