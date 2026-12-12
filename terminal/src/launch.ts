// What the launcher passes: a folder, and a command for the first tab. The launcher puts each argument in an
// environment variable (MAITRE_TERMINAL_ARG_<i>), because Electron reads the command line for itself. No imports.
export interface Launch {
  cwd?: string;
  command?: string[];
  title?: string;
  warnings: string[];
}

export function launchFromEnv(env: Record<string, string | undefined>): string[] {
  const n = Number(env.MAITRE_TERMINAL_ARGC);
  if (!Number.isInteger(n) || n < 1 || n > 1000) return [];
  return Array.from({ length: n }, (_, i) => env[`MAITRE_TERMINAL_ARG_${i}`] ?? '');
}

const VALUE = new Set(['--working-directory', '--directory', '-T', '--title']);

// --working-directory <dir> (the last wins), -T/--title <text>, and -e or -- followed by a command, which takes the
// rest of the line as it is. The first word that is not an option also starts the command.
export function parseLaunch(args: string[]): Launch {
  const out: Launch = { warnings: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '-e' || a === '--') {
      const rest = args.slice(i + 1);
      if (rest.length === 0 || rest[0] === '') out.warnings.push(`${a} needs a command; ignored`);
      else out.command = rest;
      break;
    }
    const eq = /^(--[a-z-]+)=(.*)$/s.exec(a);
    const name = eq ? eq[1]! : a;
    if (VALUE.has(name)) {
      const value = eq ? eq[2]! : args[++i];
      if (value === undefined || value === '') out.warnings.push(`${name} needs a value; ignored`);
      else if (name === '-T' || name === '--title') out.title = value;
      else out.cwd = value;
    } else if (a.startsWith('-') && a.length > 1) out.warnings.push(`unknown option ${a.slice(0, 40)}; ignored`);
    else {
      out.command = args.slice(i);
      break;
    }
  }
  return out;
}
