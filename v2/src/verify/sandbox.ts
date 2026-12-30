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
import { SENTINEL, type RunnerJob, type RunnerReport } from './protocol.js';

const RUNNER = fileURLToPath(new URL('./runner.js', import.meta.url));
const PACKAGE_ROOT = fs.realpathSync(fileURLToPath(new URL('../../..', import.meta.url)));
const TYPESCRIPT_ROOT = fs.realpathSync(
  path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')),
);

export function runSandbox(job: RunnerJob): RunnerReport {
  const root = fs.realpathSync(job.root);
  const readable = [root, PACKAGE_ROOT, TYPESCRIPT_ROOT];
  const nonce = randomBytes(16).toString('hex');
  const timeoutMs = job.config.mutation.budgetMs + 120_000;
  const child = spawnSync(
    process.execPath,
    ['--permission', ...readable.map((dir) => `--allow-fs-read=${dir}`), '--no-warnings', '--max-old-space-size=1024', RUNNER],
    {
      input: JSON.stringify({ ...job, root, nonce }),
      env: {},
      cwd: root,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 256 * 1024 * 1024,
    },
  );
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
