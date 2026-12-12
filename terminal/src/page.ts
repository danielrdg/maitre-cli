// The page: for now one terminal that fills the window.
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { TerminalApi } from './api';

declare global {
  interface Window {
    maitre: TerminalApi;
  }
}

const term = new Terminal({ fontFamily: 'ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace', fontSize: 13, cursorBlink: true, theme: { background: '#14110f', foreground: '#efe6d8' } });
const fit = new FitAddon();
term.loadAddon(fit);
term.open(document.getElementById('terminal')!);
fit.fit();

void window.maitre.open({ cols: term.cols, rows: term.rows }).then((id) => {
  window.maitre.onData((from, data) => {
    if (from === id) term.write(data);
  });
  window.maitre.onExit((from) => {
    if (from === id) term.write('\r\n[the shell ended]\r\n');
  });
  term.onData((data) => window.maitre.write(id, data));
  term.onResize((size) => window.maitre.resize(id, size));
  window.addEventListener('resize', () => fit.fit());
  term.focus();
});
