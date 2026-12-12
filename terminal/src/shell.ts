// Which program a new tab runs, on each system. Kept apart from Electron so it can be tested.
export interface ShellChoice {
  file: string;
  args: string[];
}

export function defaultShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): ShellChoice {
  if (platform === 'win32') return { file: env.COMSPEC && /powershell|pwsh/i.test(env.COMSPEC) ? env.COMSPEC : 'powershell.exe', args: ['-NoLogo'] };
  // A login shell on macOS, where a program started from the Dock has no profile loaded.
  return { file: env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash'), args: platform === 'darwin' ? ['-l'] : [] };
}
