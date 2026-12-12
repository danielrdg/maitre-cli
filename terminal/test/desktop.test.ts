import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { defaultTerminalHelp, desktopEntry, install, launcherScript, uninstall } from '../src/desktop';

test('the launcher quotes the paths it runs, for Linux and macOS', () => {
  for (const platform of ['linux', 'darwin'] as const) {
    const s = launcherScript(platform, "/opt/my apps/it's/electron", '/home/u/maitre cli/terminal');
    assert.match(s, /^#!\/bin\/sh\n# maitre-terminal launcher\n/);
    assert.ok(s.includes(`exec '/opt/my apps/it'\\''s/electron' '/home/u/maitre cli/terminal'`));
    assert.ok(s.includes('--working-directory'));
    assert.ok(s.includes('export "MAITRE_TERMINAL_ARG_$i=$a"'));
    assert.ok(s.includes('export MAITRE_TERMINAL_ARGC=$i'));
  }
});

test('the launcher passes the folder and the arguments to the app, untouched', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  try {
    const fake = join(dir, 'fake electron');
    writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$MAITRE_TERMINAL_ARGC" "$MAITRE_TERMINAL_ARG_0" "$MAITRE_TERMINAL_ARG_1" "$MAITRE_TERMINAL_ARG_2" "$MAITRE_TERMINAL_ARG_3" "$MAITRE_TERMINAL_ARG_4"\n');
    chmodSync(fake, 0o755);
    const launcher = join(dir, 'launch');
    writeFileSync(launcher, launcherScript('linux', fake, '/app'), { mode: 0o755 });
    const res = spawnSync(launcher, ['-e', 'sh', '-c', 'a b; $HOME'], { cwd: dir, encoding: 'utf8' });
    const [argc, a0, a1, a2, a3, a4] = res.stdout.split('\n');
    assert.deepEqual([argc, a0, a2, a3, a4], ['6', '--working-directory', '-e', 'sh', '-c']);
    assert.equal(statSync(a1!).isDirectory(), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the desktop entry quotes Exec as the specification asks, and is a terminal emulator', () => {
  const e = desktopEntry('/home/u/my apps/$x"y/maitre-terminal');
  assert.match(e, /^\[Desktop Entry\]\nType=Application\nName=maitre terminal\n/);
  assert.ok(e.includes('Exec="/home/u/my apps/\\\\$x\\\\"y/maitre-terminal"\n'), e);
  assert.ok(e.includes('Categories=System;TerminalEmulator;\n'));
  assert.ok(e.includes('StartupWMClass=maitre-terminal\n'));
  assert.ok(e.includes('Terminal=false\n'));
  assert.ok(desktopEntry('/a/100%/t').includes('Exec="/a/100%%/t"'));
  assert.throws(() => desktopEntry('/a\nb'));
});

test('the help is text: it names the commands and runs none', () => {
  const help = defaultTerminalHelp('/home/u/.local/bin/maitre-terminal');
  assert.match(help, /gsettings set org\.gnome\.desktop\.default-applications\.terminal exec '\/home\/u\/\.local\/bin\/maitre-terminal'/);
  assert.match(help, /exec-arg '-e'/);
  assert.match(help, /sudo update-alternatives --install \/usr\/bin\/x-terminal-emulator x-terminal-emulator '.*maitre-terminal' 50/);
  assert.match(help, /xdg-terminals\.list/);
});

test('install and uninstall do nothing on macOS and Windows, and say so', () => {
  for (const platform of ['darwin', 'win32']) {
    const place = { platform, home: '/nowhere/home', terminalDir: '/nowhere/terminal' };
    for (const run of [install, uninstall]) {
      const out = run(place);
      assert.equal(out.ok, true);
      assert.match(out.lines[0]!, new RegExp(`does not apply on ${platform}`));
    }
    assert.equal(existsSync('/nowhere'), false);
  }
});

test('install writes the two files, keeps what is not its own, and uninstall removes them', () => {
  const root = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  const home = join(root, 'home');
  const terminalDir = join(root, 'terminal');
  try {
    // A stand-in for what npm ci and the build leave: the test never reads the real Electron.
    const electron = join(terminalDir, 'node_modules', 'electron');
    mkdirSync(join(electron, 'dist'), { recursive: true });
    writeFileSync(join(electron, 'dist', 'electron'), '');
    writeFileSync(join(electron, 'path.txt'), 'electron');
    mkdirSync(join(terminalDir, 'dist'));
    writeFileSync(join(terminalDir, 'dist', 'main.cjs'), '');
    const place = { platform: 'linux', home, terminalDir };
    const launcher = join(home, '.local', 'bin', 'maitre-terminal');
    const entry = join(home, '.local', 'share', 'applications', 'maitre-terminal.desktop');

    const out = install(place);
    assert.equal(out.ok, true, out.lines.join('\n'));
    assert.match(readFileSync(launcher, 'utf8'), /# maitre-terminal launcher/);
    assert.match(readFileSync(entry, 'utf8'), /X-Maitre-Terminal=1/);
    assert.ok(out.lines.join('\n').includes('gsettings'));
    if (process.platform !== 'win32') assert.equal(statSync(launcher).mode & 0o777, 0o755);
    assert.equal(install(place).ok, true, 'a second run is fine');

    uninstall(place);
    assert.equal(existsSync(launcher) || existsSync(entry), false);

    // A file somebody else wrote is neither replaced nor removed.
    writeFileSync(launcher, 'mine');
    const refused = install(place);
    assert.equal(refused.ok, false);
    assert.equal(readFileSync(launcher, 'utf8'), 'mine');
    assert.equal(uninstall(place).ok, false);
    assert.equal(readFileSync(launcher, 'utf8'), 'mine');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('install refuses when Electron or the build is missing', () => {
  const root = mkdtempSync(join(tmpdir(), 'maitre-term-'));
  try {
    const out = install({ platform: 'linux', home: join(root, 'home'), terminalDir: join(root, 'terminal') });
    assert.equal(out.ok, false);
    assert.match(out.lines[0]!, /Electron's binary is missing/);
    assert.equal(existsSync(join(root, 'home')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
