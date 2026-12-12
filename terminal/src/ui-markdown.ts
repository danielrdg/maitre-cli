// The tree of markdown.ts as elements. Agents wrote the text, so every word of it goes in as text.
import { h } from './dom';
import { parse, type Align, type Block, type Inline } from './markdown';

type Open = (url: string) => void;

function inline(nodes: Inline[], open: Open): (Node | string)[] {
  return nodes.map((n) => {
    switch (n.t) {
      case 'text':
        return n.v;
      case 'code':
        return h('code', '', n.v);
      case 'br':
        return h('br');
      case 'link': {
        const a = h('a', '', ...inline(n.c, open));
        a.href = n.href;
        a.title = n.href;
        // The window goes nowhere: the system's browser opens it. A middle click too, not a right one.
        const go = (e: MouseEvent) => {
          e.preventDefault();
          if (e.button !== 2) open(n.href);
        };
        a.addEventListener('click', go);
        a.addEventListener('auxclick', go);
        return a;
      }
      default:
        return h(n.t, '', ...inline(n.c, open));
    }
  });
}

function cell(tag: 'th' | 'td', nodes: Inline[], align: Align, open: Open): HTMLElement {
  const el = h(tag, '', ...inline(nodes, open));
  if (align) el.style.textAlign = align;
  return el;
}

function block(b: Block, open: Open): HTMLElement {
  switch (b.t) {
    case 'heading':
      return h(`h${b.level}` as 'h1', '', ...inline(b.c, open));
    case 'para':
      return h('p', '', ...inline(b.c, open));
    case 'code':
      return h('pre', '', h('code', '', b.text));
    case 'quote':
      return h('blockquote', '', ...b.c.map((x) => block(x, open)));
    case 'rule':
      return h('hr');
    case 'list': {
      // The paragraph that starts an item needs no space around it.
      const items = b.items.map((item) => h('li', '', ...item.flatMap((x, i) => (x.t === 'para' && i === 0 ? inline(x.c, open) : [block(x, open)]))));
      if (!b.ordered) return h('ul', '', ...items);
      const ol = h('ol', '', ...items);
      ol.start = b.start;
      return ol;
    }
    case 'table': {
      const row = (tag: 'th' | 'td', cells: Inline[][]) => h('tr', '', ...cells.map((c, i) => cell(tag, c, b.align[i], open)));
      return h('div', 'table-wrap', h('table', '', h('thead', '', row('th', b.head)), h('tbody', '', ...b.rows.map((r) => row('td', r)))));
    }
  }
}

export function renderMarkdown(text: string, open: Open): HTMLElement {
  try {
    return h('div', 'md', ...parse(text).map((b) => block(b, open)));
  } catch {
    // One entry that cannot be drawn is shown as it is, and the rest of the view goes on.
    return h('div', 'md plain', text);
  }
}
