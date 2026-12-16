// The test command a repository declares, as permission rules. Without one, a commis cannot run the tests,
// and the pass can only read the diff.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from './config.js';

const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

// The commands, most specific first; each becomes the rule Bash(<command>:*).
export function testCommands(dir: string): string[] {
  const has = (f: string) => existsSync(join(dir, f));
  const out: string[] = [];
  let pkg: unknown;
  try {
    pkg = JSON.parse(read(join(dir, 'package.json')));
  } catch {
    // No package.json, or not JSON.
  }
  if (isObject(pkg) && isObject(pkg.scripts) && typeof pkg.scripts.test === 'string') {
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm';
    out.push(`${pm} test`, `${pm} run test`);
  }
  if (has('Cargo.toml')) out.push('cargo test');
  if (has('go.mod')) out.push('go test');
  if (has('pytest.ini') || /pytest/.test(read(join(dir, 'pyproject.toml')))) out.push('pytest', 'python -m pytest');
  if (has('gradlew')) out.push('./gradlew test');
  if (has('pom.xml')) out.push(has('mvnw') ? './mvnw test' : 'mvn test');
  if (/^test:/m.test(read(join(dir, 'Makefile')))) out.push('make test');
  return out;
}

// The programs the pass may start to try a case of its own, such as `node -e "..."`: the interpreter or the
// run command of what the repository is written in.
export function runners(dir: string): string[] {
  const has = (f: string) => existsSync(join(dir, f));
  const out: string[] = [];
  if (has('package.json')) out.push(has('bun.lock') || has('bun.lockb') ? 'bun' : 'node');
  if (has('Cargo.toml')) out.push('cargo run');
  if (has('go.mod')) out.push('go run');
  // The worktree has no venv (git ignores it): the pass gets the checkout's by its absolute path.
  const venv = ['.venv', 'venv'].flatMap((v) => [join(v, 'bin', 'python'), join(v, 'Scripts', 'python.exe')]).find(has);
  if (venv) out.push(join(dir, venv));
  if (['pyproject.toml', 'pytest.ini', 'setup.py', 'requirements.txt'].some(has)) out.push('python', 'python3');
  return out;
}

const rules = (commands: string[]): string[] => commands.map((c) => `Bash(${c}:*)`);
export const runnerRules = (dir: string): string[] => rules(runners(dir));
// The command a rule made here allows.
export const commandOf = (rule: string): string => rule.slice(5, -3);

export const testRules = (dir: string): string[] => testCommands(dir).map((c) => `Bash(${c}:*)`);

// Whether any rule lets a commis run something besides git and maitre-cli itself.
export const canRunTests = (rules: string[]): boolean => rules.some((r) => /^Bash\(/.test(r) && !/^Bash\(git /.test(r));
