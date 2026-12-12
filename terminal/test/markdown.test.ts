import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DEPTH, parse, type Block, type Inline } from '../src/markdown';

// The tree written short, so a whole one fits in a line.
const span = (n: Inline): string => {
  switch (n.t) {
    case 'text':
      return n.v;
    case 'code':
      return `code(${n.v})`;
    case 'br':
      return '↵';
    case 'link':
      return `link<${n.href}>(${spans(n.c)})`;
    default:
      return `${n.t}(${spans(n.c)})`;
  }
};
const spans = (c: Inline[]): string => c.map(span).join('');
const block = (b: Block): string => {
  switch (b.t) {
    case 'heading':
      return `h${b.level}[${spans(b.c)}]`;
    case 'para':
      return `p[${spans(b.c)}]`;
    case 'code':
      return `pre:${b.lang}[${b.text}]`;
    case 'rule':
      return 'hr';
    case 'quote':
      return `quote[${b.c.map(block).join(' ')}]`;
    case 'list':
      return `${b.ordered ? `ol${b.start}` : 'ul'}[${b.items.map((i) => `li[${i.map(block).join(' ')}]`).join(' ')}]`;
    case 'table':
      return `table:${b.align.map((a) => a?.[0] ?? '-').join('')}[${[b.head, ...b.rows].map((r) => r.map(spans).join('|')).join(' / ')}]`;
  }
};
const md = (s: string): string => parse(s).map(block).join(' ');

test('headings, rules and paragraphs, where a line break is one', () => {
  assert.equal(md('# One\n\n## Two ##\n### C# and F#'), 'h1[One] h2[Two] h3[C# and F#]');
  assert.equal(md('a\nb\n\nc\n---\n***\n___\n#not a heading'), 'p[a↵b] p[c] hr hr hr p[#not a heading]');
});

test('bold, italic, struck and code', () => {
  assert.equal(md('**bold** and *it* and __b__ and _i_ and ~~gone~~'), 'p[strong(bold) and em(it) and strong(b) and em(i) and del(gone)]');
  assert.equal(md('***both*** and **a *b* c**'), 'p[em(strong(both)) and strong(a em(b) c)]');
  assert.equal(md('`a **b** c` and `` x ` y ``'), 'p[code(a **b** c) and code(x ` y)]');
  assert.equal(md('about ~5 or ~6'), 'p[about ~5 or ~6]');
});

test('what does not close, or is inside a word, stays as written', () => {
  for (const s of ['snake_case_name and __init__s', '**unclosed', 'a * b * c', '`open', '[text]', '[text](', 'x ](y)', '2 < 3 > 1']) assert.equal(md(s), `p[${s}]`);
  assert.equal(md('\\*not\\* \\# \\[x](http://a.b)'), 'p[*not* # [x](link<http://a.b>(http://a.b))]');
});

test('links go to the web and nowhere else', () => {
  assert.equal(md('[the **docs**](https://x.dev/a_(b) "title")'), 'p[link<https://x.dev/a_(b)>(the strong(docs))]');
  assert.equal(md('see <http://x.dev> or https://x.dev/y. (also https://x.dev/z)'), 'p[see link<http://x.dev>(http://x.dev) or link<https://x.dev/y>(https://x.dev/y). (also link<https://x.dev/z>(https://x.dev/z))]');
  assert.equal(md('**https://x.dev**'), 'p[strong(link<https://x.dev>(https://x.dev))]');
  assert.equal(md('![a cat](https://x.dev/c.png)'), 'p[link<https://x.dev/c.png>(a cat)]');
  assert.equal(md('[http://a.dev](http://b.dev)'), 'p[link<http://b.dev>(http://a.dev)]');
  for (const s of ['[x](javascript:alert(1))', '[x](JAVASCRIPT:alert(1))', '[x](file:///etc/passwd)', '[x](data:text/html,a)', '[x](/relative)', '<javascript:alert(1)>']) assert.equal(md(s), `p[${s}]`);
});

test('HTML is text', () => {
  for (const s of ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '&lt;b&gt;']) assert.deepEqual(parse(s), [{ t: 'para', c: [{ t: 'text', v: s }] }]);
});

test('lists nest, ordered and not', () => {
  assert.equal(md('- a\n  1. b\n     - c\n  2. d\n- e'), 'ul[li[p[a] ol1[li[p[b] ul[li[p[c]]]] li[p[d]]]] li[p[e]]]');
  assert.equal(md('3. a\n4) b\n\n* c'), 'ol3[li[p[a]] li[p[b]]] ul[li[p[c]]]');
  assert.equal(md('* a\n\n  more\n\n* b'), 'ul[li[p[a] p[more]] li[p[b]]]');
  assert.equal(md('text\n- a\nafter'), 'p[text] ul[li[p[a]]] p[after]');
  assert.equal(md('in the year\n2026. It rained'), 'p[in the year↵2026. It rained]');
});

test('code blocks keep what is in them', () => {
  assert.equal(md('```ts\nconst a = **1**;\n\n  # b\n```\nafter'), 'pre:ts[const a = **1**;\n\n  # b] p[after]');
  assert.equal(md('~~~~\n~~~\n~~~~'), 'pre:[~~~]');
  assert.equal(md('```\nnever closed\n'), 'pre:[never closed\n]');
  assert.equal(md('- run:\n\n  ```sh\n  npm test\n    deeper\n  ```\n- done'), 'ul[li[p[run:] pre:sh[npm test\n  deeper]] li[p[done]]]');
});

test('quotes hold blocks', () => {
  assert.equal(md('> # t\n> - a\n> > b'), 'quote[h1[t] ul[li[p[a]]] quote[p[b]]]');
});

test('a pipe table has a head, rows and alignment', () => {
  const [table] = parse('| Break | Result |\n|---|---|\n| Guard removed | 19 failures |');
  assert.ok(table?.t === 'table');
  assert.equal(table.head.length, 2);
  assert.equal(table.rows.length, 1);
  assert.equal(block(table), 'table:--[Break|Result / Guard removed|19 failures]');
  assert.equal(md('a|b|c|d\n:--|:-:|--:|---\n1|`x|y`|a\\|b\n\n'), 'table:lcr-[a|b|c|d / 1|code(x|y)|a|b|]');
  assert.equal(md('Results:\n| a |\n|---|\n| 1 | 2 |\nend'), 'p[Results:] table:-[a / 1] p[end]');
  assert.equal(md('| a | b |\n|---|'), 'p[| a | b |↵|---|]');
  const wide = `${'|a'.repeat(65)}|\n${'|-'.repeat(65)}|`;
  assert.equal(parse(wide)[0]!.t, 'para');
});

const depth = (blocks: Block[]): number => Math.max(0, ...blocks.map((b) => (b.t === 'quote' ? 1 + depth(b.c) : b.t === 'list' ? 1 + Math.max(...b.items.map(depth)) : 0)));
const nesting = (c: Inline[]): number => Math.max(0, ...c.map((n) => ('c' in n ? 1 + nesting(n.c) : 0)));

const quick = (name: string, text: string): Block[] => {
  assert.ok(text.length >= 100_000, `${name} is only ${text.length}`);
  const from = performance.now();
  const tree = parse(text);
  const took = performance.now() - from;
  assert.ok(took < 1000, `${name} took ${took.toFixed(0)}ms`);
  return tree;
};
const fill = (unit: string, size = 100_000): string => unit.repeat(Math.ceil(size / unit.length));

test('marks that never close cost in proportion to the text', () => {
  const ticks = Array.from({ length: 600 }, (_, i) => '`'.repeat(i + 1) + 'x').join('');
  const units = ['**a ', '*a ', '__a ', '_a ', '~~a ', '*a_ ', 'a** ', '[', '](', '[a](', '<', '![', '<http://', 'http://[', '` `` ', '# # ', '[**', '*[_](x)'];
  for (const unit of units) {
    quick(unit, fill(unit));
    // Short enough to be read for marks, and many of them.
    quick(`${unit} in paragraphs`, fill(`${fill(unit, 19_000)}\n\n`));
  }
  quick('backtick runs', fill(ticks));
  quick('backtick runs in paragraphs', fill(`${ticks.slice(0, 19_000)}\n\n`));
});

test('nesting as deep as the text is long is cut at the cap', () => {
  const deep: [string, string][] = [
    ['quotes', `${'>'.repeat(5000)} ${fill('x')}`],
    ['quotes, a line each', Array.from({ length: 5000 }, () => `${'> '.repeat(10)}${'x'.repeat(10)}`).join('\n')],
    ['lists', Array.from({ length: 5000 }, (_, i) => `${'  '.repeat(i)}- x`).join('\n')],
    ['mixed', Array.from({ length: 5000 }, (_, i) => `${'  '.repeat(i)}- > x`).join('\n')],
    ['mixed on a line', fill('- > 1. ')],
  ];
  for (const [name, text] of deep) assert.ok(depth(quick(name, text)) <= MAX_DEPTH, name);
  const [para] = parse(`${'**a '.repeat(50)}${'b** '.repeat(50)}`);
  assert.ok(para?.t === 'para' && nesting(para.c) <= 8);
});

test('huge rows and lines of pipes are quick', () => {
  const [table] = quick('one row', `| a | b |\n|---|---|\n${fill('| x ')}`);
  assert.ok(table?.t === 'table' && table.rows[0]!.length === 2);
  quick('pipes', '|'.repeat(100_000));
  quick('dashes', `a|b\n${'-'.repeat(100_000)}x`);
  quick('spaces in a heading', `# a${' '.repeat(100_000)}b`);
  quick('hashes in a heading', `# ${'#'.repeat(100_000)}x`);
});
