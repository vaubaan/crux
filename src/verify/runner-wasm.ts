/**
 * Runner for Rust projects. Starts under `node --permission` like the TypeScript
 * runner, and loads the application as a WebAssembly module that imports nothing:
 * it can compute, and that is all it can do.
 */
import fs from 'node:fs';
import type { Registry, StatementSite } from './instrument.js';
import { measure } from './measure.js';
import { SENTINEL, type RunnerJob, type RunnerReport } from './protocol.js';
import { remoteSubject, type Description, type Reply, type Transport } from './remote.js';

interface Api {
  memory: WebAssembly.Memory;
  crux_alloc: (len: number) => number;
  crux_call: (pointer: number, len: number) => bigint;
  /** Chooses which of the exported simulations answers from now on, by app name. */
  crux_select: (pointer: number, len: number) => bigint;
  crux_mutant: (id: number) => void;
  crux_hits: () => bigint;
  crux_panic: () => bigint;
}

function main(job: RunnerJob): RunnerReport {
  const fail = (kind: string, message: string): RunnerReport => ({ ok: false, error: { kind, message } });
  const built = job.rust;
  if (!built) return fail('load_failed', 'No Rust build was provided.');
  const module = new WebAssembly.Module(fs.readFileSync(built.wasm));
  const imports = WebAssembly.Module.imports(module);
  if (imports.length > 0) {
    const names = imports.slice(0, 5).map((entry) => `${entry.module}.${entry.name}`).join(', ');
    return fail('import_denied', `crux: import denied — the module asks its host for ${imports.length} function(s) (${names}): simulated code may not import anything.`);
  }

  let api = new WebAssembly.Instance(module, {}).exports as unknown as Api;
  let active = -1;
  const hit = new Set<number>();
  const bytes = (packed: bigint): Uint8Array => new Uint8Array(api.memory.buffer, Number(packed >> 32n), Number(packed & 0xffffffffn));
  const collect = (): void => {
    const flags = bytes(api.crux_hits());
    for (let id = 0; id < flags.length; id++) if (flags[id]) hit.add(id);
  };
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  // A crate may export several simulations, one per app: this job's app answers. A fresh
  // instance (after a panic) starts from the first one again, so it is chosen each time.
  const select = (): Reply => {
    const choice = encoder.encode(JSON.stringify({ app: job.app.name ?? null }));
    const at = api.crux_alloc(choice.length);
    new Uint8Array(api.memory.buffer, at, choice.length).set(choice);
    return JSON.parse(decoder.decode(bytes(api.crux_select(at, choice.length)))) as Reply;
  };

  const transport: Transport = (request) => {
    if (request.op === 'mutant') {
      active = request.id as number;
      api.crux_mutant(active);
      return { r: null };
    }
    if (request.op === 'coverage') {
      collect();
      return { r: [...hit] };
    }
    if (request.op === 'violations') return { r: [] };
    const input = encoder.encode(JSON.stringify(request));
    try {
      const pointer = api.crux_alloc(input.length);
      new Uint8Array(api.memory.buffer, pointer, input.length).set(input);
      return JSON.parse(decoder.decode(bytes(api.crux_call(pointer, input.length)))) as Reply;
    } catch (error) {
      // A panic traps. The instance is no longer trustworthy: keep what it recorded and start a fresh one.
      let message = '';
      try {
        message = decoder.decode(bytes(api.crux_panic()));
        collect();
      } catch {
        // the trapped instance may not answer at all
      }
      api = new WebAssembly.Instance(module, {}).exports as unknown as Api;
      select();
      api.crux_mutant(active);
      return { e: `panic: ${message || (error instanceof Error ? error.message : String(error))}` };
    }
  };

  const selected = select();
  if (selected.e !== undefined) return fail('bad_sim', selected.e);
  const described = transport({ op: 'describe' });
  if (described.e !== undefined) return fail('bad_sim', described.e);
  const subject = remoteSubject(transport, described.r as Description, {
    registry: built.registry as unknown as Registry,
    orphans: () => built.orphans as StatementSite[],
    staticPurity: built.purity,
    now: () => Date.now(),
  });
  return measure(subject, job.config, job.mutation);
}

const job = JSON.parse(fs.readFileSync(0, 'utf8')) as RunnerJob;
let report: RunnerReport;
try {
  report = main(job);
} catch (error) {
  report = { ok: false, error: { kind: 'load_failed', message: error instanceof Error ? error.message : String(error) } };
}
process.stdout.write(`\n${SENTINEL}${job.nonce ?? ''}:${JSON.stringify(report)}\n`);
