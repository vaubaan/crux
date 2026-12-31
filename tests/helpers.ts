import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const EXAMPLE = fileURLToPath(new URL('../../examples/ticket-box', import.meta.url));

/** Copies the example project to a fresh temporary directory. */
export function copyExample(source = EXAMPLE): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-test-'));
  const skip = /crux-out|[\\/]target([\\/]|$)|__pycache__/;
  fs.cpSync(source, dir, { recursive: true, filter: (file) => !skip.test(file) });
  return fs.realpathSync(dir);
}

export const PYTHON_EXAMPLE = fileURLToPath(new URL('../../examples/ticket-box-python', import.meta.url));
export const RUST_EXAMPLE = fileURLToPath(new URL('../../examples/ticket-box-rust', import.meta.url));
const SDK = fileURLToPath(new URL('../../rust/crux', import.meta.url));

/** The Rust example in a temporary directory, with its Crux dependency made absolute. */
export function copyRustExample(): string {
  const dir = copyExample(RUST_EXAMPLE);
  edit(dir, 'Cargo.toml', 'path = "../../rust/crux"', `path = ${JSON.stringify(SDK)}`);
  return dir;
}

export const has = (command: string): boolean => spawnSync(command, ['--version'], { encoding: 'utf8' }).status === 0;

export function edit(dir: string, file: string, from: string, to: string): void {
  const full = path.join(dir, file);
  const text = fs.readFileSync(full, 'utf8');
  if (!text.includes(from)) throw new Error(`"${from}" not found in ${file}`);
  fs.writeFileSync(full, text.replace(from, to));
}

export function git(dir: string, ...args: string[]): string {
  const res = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
}

/** The example as a git repository with one commit on `main`. */
export function exampleRepo(dir = copyExample()): string {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

/** Throws away every uncommitted change, so the next scenario starts from `main`. */
export function reset(dir: string): void {
  git(dir, 'reset', '-q', '--hard', 'main');
  git(dir, 'clean', '-fdq');
}
