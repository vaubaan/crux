/**
 * Runner for Python projects. No project code is loaded in this process: the
 * application runs in a locked-down Python child (see python/verifier/sandbox.py) and
 * answers requests over two named pipes, which gives the engine a synchronous call.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { measure } from './measure.js';
import { SENTINEL, type RunnerJob, type RunnerReport } from './protocol.js';
import { remoteSubject, type Description, type Reply, type Transport } from './remote.js';
import { classify, normalize } from './zones.js';

const SANDBOX = fileURLToPath(new URL('../../../python/verifier/sandbox.py', import.meta.url));
const SKIP = new Set(['node_modules', '__pycache__', 'venv', 'env', 'dist', 'build', 'crux-out']);

function zonesOf(root: string, job: RunnerJob): Record<string, string> {
  const zones: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.py')) {
        const file = normalize(path.relative(root, full));
        zones[file] = classify(job.config, file);
      }
    }
  };
  walk(root);
  return zones;
}

function main(job: RunnerJob): RunnerReport {
  const root = fs.realpathSync(job.root);
  const fail = (kind: string, message: string): RunnerReport => ({ ok: false, error: { kind, message } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-py-'));
  const requests = path.join(dir, 'requests');
  const replies = path.join(dir, 'replies');
  const errors = path.join(dir, 'stderr');
  if (spawnSync('mkfifo', [requests, replies]).status !== 0) {
    return fail('sandbox_failed', 'Python projects need named pipes (mkfifo), which this system does not provide.');
  }
  // Opened read-write so that neither side can block the other while starting up.
  const out = fs.openSync(requests, fs.constants.O_RDWR);
  const inp = fs.openSync(replies, fs.constants.O_RDWR);
  const stderr = fs.openSync(errors, 'w');
  // If Python exits for any reason, the shell answers in its place: a read never hangs.
  const script = '"$0" -I -B "$1" "$2" "$3"; printf \'{"e":"the Python sandbox exited","kind":"sandbox_failed","dead":true}\\n\' > "$3"';
  const child = spawn('/bin/sh', ['-c', script, job.python ?? 'python3', SANDBOX, requests, replies], {
    env: {},
    cwd: root,
    stdio: ['ignore', 'ignore', stderr],
  });

  const buffer = Buffer.alloc(1 << 16);
  let pending = '';
  let dead = false;
  const transport: Transport = (request) => {
    if (dead) return { e: 'CruxError: the Python sandbox is gone' };
    const data = Buffer.from(`${JSON.stringify(request)}\n`);
    for (let sent = 0; sent < data.length; ) sent += fs.writeSync(out, data, sent);
    let end = pending.indexOf('\n');
    while (end === -1) {
      const read = fs.readSync(inp, buffer, 0, buffer.length, null);
      pending += buffer.toString('utf8', 0, read);
      end = pending.indexOf('\n');
    }
    const line = pending.slice(0, end);
    pending = pending.slice(end + 1);
    const reply = JSON.parse(line) as Reply & { dead?: boolean };
    if (reply.dead) dead = true;
    return reply;
  };

  try {
    const boot = transport({
      root,
      sim: job.config.sim,
      zones: zonesOf(root, job),
      allowPackages: job.config.sandbox.allowPackages,
      mutation: job.mutation,
    });
    if (boot.e !== undefined) {
      const detail = dead ? `\n${fs.readFileSync(errors, 'utf8').trim().split('\n').slice(-6).join('\n')}` : '';
      return fail(boot.kind ?? 'load_failed', `${boot.e}${detail}`);
    }
    const subject = remoteSubject(transport, boot.r as Description, { now: () => Date.now() });
    return measure(subject, job.config, job.mutation);
  } finally {
    child.kill();
    for (const fd of [out, inp, stderr]) fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const job = JSON.parse(fs.readFileSync(0, 'utf8')) as RunnerJob;
let report: RunnerReport;
try {
  report = main(job);
} catch (error) {
  report = { ok: false, error: { kind: 'load_failed', message: error instanceof Error ? error.message : String(error) } };
}
const text = Buffer.from(`\n${SENTINEL}${job.nonce ?? ''}:${JSON.stringify(report)}\n`);
for (let sent = 0; sent < text.length; ) sent += fs.writeSync(1, text, sent);
process.exit(0);
