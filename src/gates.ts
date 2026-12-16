// What must hold before `improve ship` merges a pull request by itself, and the files it never merges alone.
// This is the one place the list lives, and it protects itself.

// A trailing "/" is a folder. The rest are files, from the top of the repository.
export const PROTECTED = [
  // What decides permissions, the verdict, the gates and the accounts.
  'src/checks.ts',
  'src/supervisor.ts',
  'src/brigade.ts',
  'src/crew.ts',
  'src/chef.ts',
  'src/git.ts',
  'src/config.ts',
  'src/accounts.ts',
  'src/account-cli.ts',
  'src/mcp.ts',
  'src/proc.ts',
  // What decides which work leaves the machine for another vendor, and what is run to send it.
  'src/codex.ts',
  'src/gates.ts',
  'src/improve.ts',
  // What holds the approval, decides when guards are owed, when an improvement is due, and what is run.
  'src/rooms.ts',
  'src/rules.ts',
  'src/friction.ts',
  'src/store.ts',
  'src/cli.ts',
  'tsconfig.json',
  // The tests that hold the gates in place.
  'test/gates.test.ts',
  'test/improve.test.ts',
  'test/friction.test.ts',
  'test/rules.test.ts',
  'roles/',
  '.github/',
  '.claude/',
  '.mcp.json',
  'scripts/',
  'bin/',
];

// In any folder.
export const PROTECTED_NAMES = ['package.json', 'package-lock.json'];

const norm = (f: string) => f.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();

export function protectedHits(files: string[]): string[] {
  return files.filter((f) => {
    const n = norm(f);
    return PROTECTED.some((p) => (p.endsWith('/') ? n.startsWith(p) : n === p)) || PROTECTED_NAMES.includes(n.split('/').at(-1)!);
  });
}

export interface Check {
  name: string;
  bucket: string;
}

export interface GateInput {
  merge: boolean;
  checks: Check[];
  // The head commit on GitHub and the one the pass approved.
  head: string;
  approved: string;
  // 'unknown' when the threads could not all be read.
  unresolved: number | 'unknown';
  // 'unknown' when the diff could not be read.
  files: string[] | 'unknown';
}

// The gates that need no waiting for CI.
export function earlyGates(i: Pick<GateInput, 'merge' | 'head' | 'approved' | 'files'>): string[] {
  const hits = i.files === 'unknown' ? [] : protectedHits(i.files);
  return [
    ...(i.merge ? [] : ['improve.merge: it is not true in config.json']),
    ...(i.head === i.approved ? [] : [`head: GitHub has ${i.head.slice(0, 12)}, the pass approved ${i.approved.slice(0, 12)}`]),
    ...(i.files === 'unknown' ? ['protected files: the changed files could not be read'] : []),
    ...(hits.length === 0 ? [] : [`protected files: ${hits.slice(0, 5).join(', ')}${hits.length > 5 ? `, and ${hits.length - 5} more` : ''} wait for you`]),
  ];
}

export function lateGates(i: Pick<GateInput, 'checks' | 'unresolved'>): string[] {
  // Anything but a finished success, a value gh adds later included, is not a pass.
  const notPassed = i.checks.filter((c) => c.bucket !== 'pass');
  return [
    ...(i.checks.length === 0 ? ['checks: the pull request has none'] : []),
    ...(notPassed.length > 0 ? [`checks: ${notPassed.length} not succeeded (${notPassed.slice(0, 3).map((c) => `${c.name} ${c.bucket}`).join(', ')})`] : []),
    ...(i.unresolved === 0 ? [] : [`review threads: ${i.unresolved === 'unknown' ? 'could not read them all' : `${i.unresolved} unresolved`}`]),
  ];
}

// The failures, each naming its gate. Empty means the pull request may be merged.
export const mergeGates = (i: GateInput): string[] => [...earlyGates(i), ...lateGates(i)];
