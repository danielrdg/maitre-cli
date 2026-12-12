// Makes the terminal startable from anywhere on Linux: a launcher in ~/.local/bin and a desktop entry in
// ~/.local/share/applications. Nothing outside the home folder, no sudo, and the system's default terminal is left
// to the user. No electron and no DOM.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { electronBinary, electronMissing } from './electron-bin';

export const LAUNCHER_MARK = '# maitre-terminal launcher';
export const ENTRY_MARK = 'X-Maitre-Terminal=1';
export const WM_CLASS = 'maitre-terminal';

const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

// A /bin/sh script that hands its arguments to the app in environment variables (Electron reads the command line
// for itself), starting in the folder it was called from unless --working-directory says otherwise.
export function launcherScript(platform: 'linux' | 'darwin', electron: string, app: string): string {
  void platform;
  return [
    '#!/bin/sh',
    LAUNCHER_MARK,
    '# Written by `npm run install-desktop` in the terminal folder; `npm run uninstall-desktop` removes it.',
    'export MAITRE_TERMINAL_ARG_0=--working-directory',
    'export "MAITRE_TERMINAL_ARG_1=$PWD"',
    'i=2',
    'for a in "$@"; do',
    '  export "MAITRE_TERMINAL_ARG_$i=$a"',
    '  i=$((i + 1))',
    'done',
    'export MAITRE_TERMINAL_ARGC=$i',
    `exec ${quote(electron)} ${quote(app)}`,
    '',
  ].join('\n');
}

// The Exec value as the Desktop Entry specification wants it: in double quotes with " ` $ \ escaped, % doubled,
// and then every backslash doubled again for the string level of the file.
const execValue = (launcher: string): string => `"${launcher.replace(/(["`$\\])/g, '\\$1').replaceAll('%', '%%')}"`.replaceAll('\\', '\\\\');

export function desktopEntry(launcher: string): string {
  if (/[\n\r]/.test(launcher)) throw new Error('the launcher path has a line break');
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=maitre terminal',
    'Comment=A terminal for maitre-cli: shells and Claude sessions in tabs',
    `Exec=${execValue(launcher)}`,
    `TryExec=${launcher.replaceAll('\\', '\\\\')}`,
    'Terminal=false',
    'Categories=System;TerminalEmulator;',
    `StartupWMClass=${WM_CLASS}`,
    'StartupNotify=true',
    ENTRY_MARK,
    '',
  ].join('\n');
}

// What to run to make it the default. It is printed, never run: that choice is the user's.
export function defaultTerminalHelp(launcher: string): string {
  return [
    'To make it the default terminal, run what fits your system (none of this was run):',
    '',
    'GNOME (Ubuntu, Fedora):',
    `  gsettings set org.gnome.desktop.default-applications.terminal exec ${quote(launcher)}`,
    `  gsettings set org.gnome.desktop.default-applications.terminal exec-arg '-e'`,
    '',
    'Debian, Ubuntu (x-terminal-emulator, needs sudo):',
    `  sudo update-alternatives --install /usr/bin/x-terminal-emulator x-terminal-emulator ${quote(launcher)} 50`,
    `  sudo update-alternatives --set x-terminal-emulator ${quote(launcher)}`,
    '',
    'Desktops that read the xdg-terminal-exec list (put the line in ~/.config/xdg-terminals.list):',
    '  maitre-terminal.desktop',
    '',
  ].join('\n');
}

export interface Place {
  platform: string;
  home: string;
  // The terminal/ folder of the checkout.
  terminalDir: string;
}
export interface Outcome {
  ok: boolean;
  lines: string[];
}

const files = (home: string) => ({ launcher: join(home, '.local', 'bin', 'maitre-terminal'), entry: join(home, '.local', 'share', 'applications', 'maitre-terminal.desktop') });
const mine = (file: string, mark: string): boolean | undefined => {
  if (!existsSync(file)) return undefined;
  try {
    return readFileSync(file, 'utf8').includes(mark);
  } catch {
    return false;
  }
};
const notHere = (platform: string, what: string): Outcome => ({ ok: true, lines: [`${what} does not apply on ${platform}: it is for Linux.`] });

export function install({ platform, home, terminalDir }: Place): Outcome {
  if (platform !== 'linux') return notHere(platform, 'install-desktop');
  const electronDir = join(terminalDir, 'node_modules', 'electron');
  const missing = electronMissing(electronDir, platform, existsSync, {});
  if (missing !== undefined) return { ok: false, lines: [missing.trim()] };
  const main = join(terminalDir, 'dist', 'main.cjs');
  if (!existsSync(main)) return { ok: false, lines: [`${main} is missing. Run: npm run build --prefix terminal`] };
  const f = files(home);
  for (const [file, mark] of [[f.launcher, LAUNCHER_MARK], [f.entry, ENTRY_MARK]] as const) {
    if (mine(file, mark) === false) return { ok: false, lines: [`${file} exists and was not written by this script; it is left as it is. Move it away and run this again.`] };
  }
  mkdirSync(join(home, '.local', 'bin'), { recursive: true });
  mkdirSync(join(home, '.local', 'share', 'applications'), { recursive: true });
  writeFileSync(f.launcher, launcherScript('linux', join(electronDir, 'dist', electronBinary(platform)), terminalDir), { mode: 0o755 });
  // The mode of an existing file is kept by a write, and the umask trims a new one.
  chmodSync(f.launcher, 0o755);
  writeFileSync(f.entry, desktopEntry(f.launcher));
  return { ok: true, lines: [`wrote ${f.launcher}`, `wrote ${f.entry}`, '', defaultTerminalHelp(f.launcher)] };
}

export function uninstall({ platform, home }: Place): Outcome {
  if (platform !== 'linux') return notHere(platform, 'uninstall-desktop');
  const f = files(home);
  const lines: string[] = [];
  let ok = true;
  for (const [file, mark] of [[f.launcher, LAUNCHER_MARK], [f.entry, ENTRY_MARK]] as const) {
    const state = mine(file, mark);
    if (state === undefined) lines.push(`${file} is not there`);
    else if (state) {
      rmSync(file);
      lines.push(`removed ${file}`);
    } else {
      ok = false;
      lines.push(`${file} was not written by this script; it is left as it is`);
    }
  }
  return { ok, lines };
}
