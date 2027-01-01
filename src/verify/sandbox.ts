/**
 * The trusted side of the boundary: starts the runner in a locked-down child process
 * and reads back one JSON report. Project code never runs in this process.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { languageOf } from './lang.js';
import { SENTINEL, type RunnerJob, type RunnerReport } from './protocol.js';
import { buildRust, type RustBuild } from './rust.js';
import type { AppEntry, CruxConfig } from './zones.js';

const RUNNER = fileURLToPath(new URL('./runner.js', import.meta.url));
const PYTHON_RUNNER = fileURLToPath(new URL('./runner-python.js', import.meta.url));
const WASM_RUNNER = fileURLToPath(new URL('./runner-wasm.js', import.meta.url));
const PACKAGE_ROOT = fs.realpathSync(fileURLToPath(new URL('../../..', import.meta.url)));
const TYPESCRIPT_ROOT = fs.realpathSync(
  path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')),
);

function which(command: string): string {
  if (command.includes(path.sep)) return command;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(dir, command);
    if (dir && fs.existsSync(candidate)) return candidate;
  }
  return command;
}

/** What one app of the project measured, in its own sandbox. */
export interface AppRun {
  /** The name in `apps`, or the app's own name when the config gives `sim` alone. */
  readonly name: string;
  readonly report: RunnerReport;
}

/**
 * Runs each app of the project in a sandbox of its own, with the same seeds. A Rust crate is
 * built once for all of them. An app whose simulation loads another app than the one named
 * in the config does not load.
 */
export function runSandboxes(opts: { root: string; config: CruxConfig; mutation: boolean }): AppRun[] {
  const { config } = opts;
  const root = fs.realpathSync(opts.root);
  let built: RustBuild | undefined;
  if (languageOf(config) === 'rust') built = buildRust(root, config, opts.mutation);
  try {
    return config.apps.map((app) => {
      const report = runOne(root, config, app, opts.mutation, built);
      return { name: app.name ?? report.app?.name ?? app.sim, report };
    });
  } finally {
    if (built?.ok) built.cleanup();
  }
}

function runOne(root: string, config: CruxConfig, app: AppEntry, mutation: boolean, built: RustBuild | undefined): RunnerReport {
  if (built && !built.ok) return { ok: false, error: built.error };
  if (built && !fs.existsSync(path.join(root, app.sim))) return { ok: false, error: { kind: 'no_sim', message: `Simulation entry "${app.sim}" does not exist.` } };
  const report = runSandbox({ root, config, app, mutation }, built?.ok ? built : undefined);
  if (report.ok && app.name !== undefined && report.app && report.app.name !== app.name) {
    return {
      ok: false,
      error: { kind: 'bad_sim', message: `"${app.sim}" simulates the app "${report.app.name}", and crux.config.json names it "${app.name}".` },
    };
  }
  return report;
}

/** One sandbox for one app. A Rust build made beforehand is reused; otherwise one is made. */
export function runSandbox(job: RunnerJob, prebuilt?: Extract<RustBuild, { ok: true }>): RunnerReport {
  const root = fs.realpathSync(job.root);
  const lang = languageOf(job.config);
  const nonce = randomBytes(16).toString('hex');
  const timeoutMs = job.config.mutation.budgetMs + 180_000;
  let args: string[];
  let extra: Partial<RunnerJob> = {};
  let cleanup = (): void => undefined;
  if (lang === 'python') {
    // The Python child is the sandbox here; this Node process only hosts the engine.
    args = ['--no-warnings', '--max-old-space-size=1024', PYTHON_RUNNER];
    extra = { python: which(process.env.CRUX_PYTHON ?? 'python3') };
  } else if (lang === 'rust') {
    const built = prebuilt ?? buildRust(root, job.config, job.mutation);
    if (!built.ok) return { ok: false, error: built.error };
    const readable = [PACKAGE_ROOT, path.dirname(built.rust.wasm)];
    args = ['--permission', ...readable.map((dir) => `--allow-fs-read=${dir}`), '--no-warnings', '--max-old-space-size=1024', WASM_RUNNER];
    extra = { rust: built.rust };
    if (!prebuilt) cleanup = built.cleanup;
  } else {
    const readable = [root, PACKAGE_ROOT, TYPESCRIPT_ROOT];
    args = ['--permission', ...readable.map((dir) => `--allow-fs-read=${dir}`), '--no-warnings', '--max-old-space-size=1024', RUNNER];
  }
  const child = spawnSync(process.execPath, args, {
    input: JSON.stringify({ ...job, ...extra, root, nonce }),
    env: {},
    cwd: root,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 256 * 1024 * 1024,
  });
  cleanup();
  const fail = (kind: string, message: string): RunnerReport => ({ ok: false, error: { kind, message } });
  if (child.error) return fail('sandbox_failed', child.error.message);
  const tag = `${SENTINEL}${nonce}:`;
  const marker = child.stdout.lastIndexOf(tag);
  if (marker === -1) {
    const tail = (child.stderr || child.stdout || '').trim().split('\n').slice(-6).join('\n');
    return fail('sandbox_failed', `The sandbox exited with code ${child.status} without a report.\n${tail}`);
  }
  try {
    return JSON.parse(child.stdout.slice(marker + tag.length)) as RunnerReport;
  } catch {
    return fail('sandbox_failed', 'The sandbox produced an unreadable report.');
  }
}
