/**
 * Build step for Rust projects (trusted side).
 *
 *   instrument  pure files get coverage and mutants; every simulated file is checked for
 *               zone crossings and ambient authority
 *   build       the instrumented copy is compiled to WebAssembly with the verifier's
 *               own copy of the Crux crate
 *   retry       a mutant that does not type-check is switched off and the build repeated
 *
 * The resulting module has no imports: simulated Rust code cannot reach a clock, a
 * file or a socket, whatever it tries.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { MutantSite, StatementSite } from './instrument.js';
import type { RunnerJob } from './protocol.js';
import { classify, normalize, type CruxConfig } from './zones.js';

const PACKAGE_ROOT = fs.realpathSync(fileURLToPath(new URL('../../..', import.meta.url)));
const SDK = path.join(PACKAGE_ROOT, 'rust', 'crux');
const INSTRUMENT_CRATE = path.join(PACKAGE_ROOT, 'rust', 'crux-instrument');
const PREBUILT = path.join(PACKAGE_ROOT, 'dist', 'rust', 'crux_instrument.wasm');
const TARGET = 'wasm32-unknown-unknown';
const SKIP = new Set(['target', 'node_modules', 'crux-out']);
const MAX_ROUNDS = 6;

export type RustBuild =
  | { ok: true; rust: NonNullable<RunnerJob['rust']>; cleanup: () => void }
  | { ok: false; error: { kind: string; message: string } };

interface InstrumentOutput {
  files: { path: string; source: string }[];
  statements: StatementSite[];
  mutants: (MutantSite & { disabled: boolean })[];
  violations: { what: string; file: string; line: number }[];
  denied: string[];
  bypass?: string[];
  pure_uses?: { file: string; target: string; item: string }[];
  errors: string[];
}

export function cacheDir(): string {
  return process.env.CRUX_CACHE ?? path.join(os.homedir(), '.cache', 'crux');
}

function cargo(args: string[], env: Record<string, string>): { ok: boolean; stdout: string; stderr: string; missing: boolean } {
  const res = spawnSync('cargo', args, { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 512 * 1024 * 1024 });
  const missing = (res.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
  return { ok: res.status === 0, stdout: res.stdout ?? '', stderr: res.stderr ?? '', missing };
}

/** Builds the instrumenter to WebAssembly (used when the package ships without a prebuilt one). */
export function buildInstrumenter(out: string): string | undefined {
  const target = path.join(cacheDir(), 'instrument-target');
  const res = cargo(['build', '--release', '--target', TARGET, '--manifest-path', path.join(INSTRUMENT_CRATE, 'Cargo.toml')], { CARGO_TARGET_DIR: target });
  if (!res.ok) return res.missing ? 'cargo was not found' : res.stderr.trim().split('\n').slice(-8).join('\n');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(path.join(target, TARGET, 'release', 'crux_instrument.wasm'), out);
  return undefined;
}

let instrumenter: ((job: unknown) => InstrumentOutput) | undefined;

function loadInstrumenter(): ((job: unknown) => InstrumentOutput) | string {
  if (instrumenter) return instrumenter;
  let file = PREBUILT;
  if (!fs.existsSync(file)) {
    file = path.join(cacheDir(), 'crux_instrument.wasm');
    if (!fs.existsSync(file)) {
      const failure = buildInstrumenter(file);
      if (failure) return `Could not build the Rust instrumenter: ${failure}`;
    }
  }
  const instance = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)), {});
  const api = instance.exports as unknown as {
    memory: WebAssembly.Memory;
    crux_alloc: (len: number) => number;
    crux_instrument: (pointer: number, len: number) => bigint;
  };
  instrumenter = (job) => {
    const input = Buffer.from(JSON.stringify(job));
    const pointer = api.crux_alloc(input.length);
    new Uint8Array(api.memory.buffer, pointer, input.length).set(input);
    const packed = api.crux_instrument(pointer, input.length);
    const at = Number(packed >> 32n);
    const len = Number(packed & 0xffffffffn);
    return JSON.parse(Buffer.from(new Uint8Array(api.memory.buffer, at, len)).toString('utf8')) as InstrumentOutput;
  };
  return instrumenter;
}

function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(normalize(path.relative(root, full)));
    }
  };
  walk(root);
  return out.sort();
}

/** Writes only what changed, so that cargo rebuilds only what changed. */
function sync(dir: string, files: Map<string, Buffer>): void {
  const existing = fs.existsSync(dir) ? listFiles(dir) : [];
  for (const file of existing) {
    if (!files.has(file) && file !== 'Cargo.lock') fs.rmSync(path.join(dir, file));
  }
  for (const [file, content] of files) {
    const target = path.join(dir, file);
    if (fs.existsSync(target) && fs.readFileSync(target).equals(content)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

/**
 * Gives the project's crate a unit of its own in the shared build-dir.
 *
 * Cargo identifies the unit of a workspace member by its name and version, not by where it
 * lives. Two projects with the same crate name would share one unit, and cargo, comparing
 * file times, would decide that the second one needs no rebuild and hand it the module of
 * the first. Build metadata in the version (`0.1.0+crux.<tag>`) makes the unit distinct and
 * changes nothing else: neither the crate name nor the code.
 */
export function ownUnit(manifest: string, tag: string): string {
  const section = /^\[package\][ \t]*$/m.exec(manifest);
  if (!section) return manifest;
  const start = section.index + section[0].length;
  const next = /^\[/m.exec(manifest.slice(start));
  const end = next ? start + next.index : manifest.length;
  const body = manifest.slice(start, end);
  const version = /^([ \t]*version[ \t]*=[ \t]*")([^"+]*)(?:\+[^"]*)?(")/m;
  const tagged = version.test(body)
    ? body.replace(version, `$1$2+crux.${tag}$3`)
    : /^[ \t]*version[ \t]*[.=]/m.test(body)
      ? body // inherited from a workspace: left as it is
      : `\nversion = "0.0.0+crux.${tag}"${body}`;
  return manifest.slice(0, start) + tagged + manifest.slice(end);
}

/** Static pass only: which files outside the container reach the logic directly, and what spec files use from the pure zone. */
export function instrumentRust(root: string, config: CruxConfig, files: string[]): { bypass: string[]; pureUses: { file: string; target: string; item: string }[] } {
  const instrument = loadInstrumenter();
  if (typeof instrument === 'string') return { bypass: [], pureUses: [] };
  const sources = files
    .filter((file) => file.startsWith('src/') && file.endsWith('.rs'))
    .map((file) => ({ path: file, zone: classify(config, file), source: fs.readFileSync(path.join(root, file), 'utf8') }));
  const out = instrument({ files: sources, mutate: false, disabled: [] });
  return { bypass: out.bypass ?? [], pureUses: out.pure_uses ?? [] };
}

export function buildRust(root: string, config: CruxConfig, mutation: boolean): RustBuild {
  const fail = (kind: string, message: string): RustBuild => ({ ok: false, error: { kind, message } });
  const manifest = path.join(root, 'Cargo.toml');
  if (!fs.existsSync(manifest)) return fail('load_failed', 'Rust projects need a Cargo.toml next to crux.config.json.');
  if (!fs.existsSync(path.join(root, config.sim))) return fail('no_sim', `Simulation entry "${config.sim}" does not exist.`);
  const instrument = loadInstrumenter();
  if (typeof instrument === 'string') return fail('load_failed', instrument);

  // The crate under test is always linked against the verifier's own copy of Crux.
  const dependency = /^[ \t]*crux[ \t]*=[ \t]*\{[^}\n]*\}[ \t]*$/m;
  const manifestText = fs.readFileSync(manifest, 'utf8');
  if (!dependency.test(manifestText)) {
    return fail('load_failed', 'Cargo.toml must declare Crux on one line: crux = { package = "vaubaan-crux", ... }');
  }
  const all = listFiles(root);
  const sources = all
    .filter((file) => file.startsWith('src/') && file.endsWith('.rs'))
    .map((file) => ({ path: file, zone: classify(config, file), source: fs.readFileSync(path.join(root, file), 'utf8') }));

  const buildTag = createHash('sha1').update(root).digest('hex').slice(0, 16);
  const buildDir = path.join(cacheDir(), 'build', buildTag);
  const env = {
    // Every project made from the template has the same crate name. Each one gets its own
    // output directory, and its own compiled unit (see `ownUnit`); dependencies stay compiled
    // once, in the shared build-dir (cargo 1.91 and later; older versions ignore it and
    // compile them per project).
    CARGO_TARGET_DIR: path.join(buildDir, 'target'),
    CARGO_BUILD_BUILD_DIR: path.join(cacheDir(), 'target'),
    RUSTFLAGS: '--cap-lints=warn',
    CARGO_PROFILE_DEV_DEBUG: '0',
    CARGO_PROFILE_DEV_OPT_LEVEL: '1',
  };
  const disabled = new Set<number>();
  let mutate = mutation;
  let output: InstrumentOutput | undefined;
  let wasm: string | undefined;
  let lastErrors = '';

  for (let round = 0; round <= MAX_ROUNDS + 1 && !wasm; round++) {
    output = instrument({ files: sources, mutate, disabled: [...disabled] });
    if (output.errors.length > 0) return fail('load_failed', output.errors.join('\n'));
    if (output.denied.length > 0) return fail('import_denied', output.denied[0]!);

    const files = new Map<string, Buffer>();
    for (const file of all) files.set(file, fs.readFileSync(path.join(root, file)));
    for (const file of output.files) files.set(file.path, Buffer.from(file.source));
    files.set('Cargo.toml', Buffer.from(ownUnit(manifestText.replace(dependency, `crux = { package = "vaubaan-crux", path = ${JSON.stringify(SDK)} }`), buildTag)));
    sync(buildDir, files);

    const res = cargo(['build', '--lib', '--target', TARGET, '--message-format=json', '--manifest-path', path.join(buildDir, 'Cargo.toml')], env);
    if (res.missing) return fail('load_failed', 'Rust projects need cargo and the wasm32-unknown-unknown target (rustup target add wasm32-unknown-unknown).');
    const errors: { file: string; at: number; text: string }[] = [];
    for (const line of res.stdout.split('\n')) {
      if (!line.startsWith('{')) continue;
      let message: { reason?: string; manifest_path?: string; filenames?: string[]; message?: { level?: string; rendered?: string; spans?: { file_name: string; byte_start: number; is_primary: boolean }[] } };
      try {
        message = JSON.parse(line) as typeof message;
      } catch {
        continue;
      }
      if (message.reason === 'compiler-artifact' && message.manifest_path === path.join(buildDir, 'Cargo.toml')) {
        wasm = message.filenames?.find((name) => name.endsWith('.wasm')) ?? wasm;
      }
      if (message.reason === 'compiler-message' && message.message?.level === 'error') {
        const span = message.message.spans?.find((candidate) => candidate.is_primary) ?? message.message.spans?.[0];
        errors.push({ file: span ? normalize(span.file_name) : '', at: span?.byte_start ?? 0, text: message.message.rendered ?? '' });
      }
    }
    if (res.ok && wasm) break;
    wasm = undefined;
    lastErrors = errors.length > 0 ? errors.slice(0, 3).map((error) => error.text.trim()).join('\n') : res.stderr.trim().split('\n').slice(-10).join('\n');
    if (!mutate) break;

    // Which mutants do not type-check? Each one carries a marker just before its code.
    let found = 0;
    for (const error of errors) {
      const source = output.files.find((file) => file.path === error.file)?.source;
      if (!source) continue;
      const before = Buffer.from(source).subarray(0, error.at).toString('utf8');
      const marks = [...before.matchAll(/_CX_(\d+)/g)];
      const id = marks.length > 0 ? Number(marks[marks.length - 1]![1]) : undefined;
      if (id !== undefined && !disabled.has(id)) {
        disabled.add(id);
        found++;
      }
    }
    if (found === 0 || round >= MAX_ROUNDS) mutate = false;
  }

  if (!wasm || !output) {
    return fail('load_failed', `The project does not build to WebAssembly.\n${lastErrors}`);
  }
  if (WebAssembly.Module.exports(new WebAssembly.Module(fs.readFileSync(wasm))).every((entry) => entry.name !== 'crux_call')) {
    return fail('bad_sim', 'The crate exports no simulation: add `crux::export!(crate::sim::sim);` to src/lib.rs and `crate-type = ["cdylib", "rlib"]` to Cargo.toml.');
  }
  const runDir = path.join(cacheDir(), 'run', randomBytes(8).toString('hex'));
  fs.mkdirSync(runDir, { recursive: true });
  const module = path.join(runDir, 'app.wasm');
  fs.copyFileSync(wasm, module);
  return {
    ok: true,
    cleanup: () => fs.rmSync(runDir, { recursive: true, force: true }),
    rust: {
      wasm: module,
      registry: {
        statements: output.statements,
        mutants: output.mutants.filter((site) => !site.disabled).map(({ disabled: _off, ...site }) => site),
      },
      orphans: [],
      purity: output.violations,
    },
  };
}
