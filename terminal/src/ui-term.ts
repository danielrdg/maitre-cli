// One terminal in the page: xterm with its addons.
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITerminalOptions } from '@xterm/xterm';

export interface TermView {
  el: HTMLElement;
  term: Terminal;
  // Takes the size of the window, when the tab is in front.
  fit(): void;
  find(text: string, back: boolean): void;
  dispose(): void;
}

export function createTerm(parent: HTMLElement, options: ITerminalOptions, openLink: (url: string) => void): TermView {
  const el = document.createElement('div');
  el.className = 'view term';
  const inner = document.createElement('div');
  el.append(inner);
  parent.append(el);

  // linkHandler is for the links a program marks as such; without it xterm would open them itself.
  const term = new Terminal({ ...options, allowProposedApi: true, cursorBlink: true, scrollback: 10_000, linkHandler: { activate: (_e, url) => openLink(url) } });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(new WebLinksAddon((_e, url) => openLink(url)));
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  term.open(inner);

  return {
    el,
    term,
    fit: () => {
      // A hidden element has no size to fit to.
      if (!el.hidden) fit.fit();
    },
    find: (text, back) => {
      if (back) search.findPrevious(text);
      else search.findNext(text);
    },
    dispose: () => {
      term.dispose();
      el.remove();
    },
  };
}
