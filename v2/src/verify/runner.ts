/**
 * The sandbox side. This file is the entry point of a child process started with
 * `node --permission`, an empty environment and read-only access to the project.
 * It is the only place where project code is ever executed.
 *
 * Capabilities are removed rather than linted:
 *   - imports are resolved by a hook that knows the importer's zone (no builtins, no
 *     undeclared packages, no adapters, nothing outside the project)
 *   - clock, randomness, timers, network and console are replaced by tripwires
 *   - the filesystem, child processes and workers are denied by Node itself
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isBuiltin, registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { policyMatrix } from '../core/kernel.js';
import { brandOf, type AppDef } from '../core/types.js';
import { runSim, type SimDef, type SimOptions } from '../sim/engine.js';
import { createCx, instrument, LOOP_BUDGET, type Registry } from './instrument.js';
import { classify, normalize, type Zone } from './zones.js';
import { SENTINEL, type MutantReport, type MutantStatus, type RunnerJob, type RunnerReport } from './protocol.js';

const PACKAGE = '@vaubaan/crux-v2';
const INDEX_URL = new URL('../index.js', import.meta.url).href;

/** Which zones a file may import from, once inside the sandbox. */
const MAY_IMPORT: Partial<Record<Zone, readonly Zone[]>> = {
  pure: ['pure', 'spec'],
  spec: ['spec', 'pure'],
  sim: ['sim', 'pure', 'spec'],
};

const realNow = Date.now.bind(Date);
let nonce = '';

async function main(): Promise<RunnerReport> {
  const started = realNow();
  const job = JSON.parse(fs.readFileSync(0, 'utf8')) as RunnerJob;
  nonce = job.nonce ?? '';
  const root = fs.realpathSync(job.root);
  const { config } = job;
  const registry: Registry = { statements: [], mutants: [] };
  const cx = createCx();
  (globalThis as Record<string, unknown>).__cx = cx;

  const rel = (file: string): string => normalize(path.relative(root, file));
  const inRoot = (file: string): boolean => !path.relative(root, file).startsWith('..') && !path.isAbsolute(path.relative(root, file));

  // --- tripwires -----------------------------------------------------------------------
  const violations: { what: string; at: number }[] = [];
  const loaded = new Set<string>();
  /** Greater than zero while our own tooling runs (the TypeScript compiler reads the clock). */
  let tooling = 0;
  let trips = 0;
  let lastTrip = '';
  const trip = (what: string): void => {
    if (tooling > 0) return;
    trips++;
    lastTrip = what;
    if (!violations.some((v) => v.what === what && v.at === cx.at)) violations.push({ what, at: cx.at });
  };
  const lock = (target: object, name: string, value: unknown): void => {
    Object.defineProperty(target, name, { value, writable: false, configurable: false, enumerable: false });
  };
  const RealDate = Date;
  class GuardedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) {
        trip('new Date() reads the wall clock');
        super(0);
      } else {
        super(...(args as [number]));
      }
    }
    static override now(): number {
      trip('Date.now() reads the wall clock');
      return 0;
    }
  }
  lock(globalThis, 'Date', GuardedDate);
  lock(Math, 'random', () => (trip('Math.random() is not seeded'), 0.5));
  lock(performance, 'now', () => (trip('performance.now() reads the wall clock'), 0));
  lock(globalThis.crypto, 'randomUUID', () => (trip('crypto.randomUUID() is not seeded'), '00000000-0000-4000-8000-000000000000'));
  lock(globalThis.crypto, 'getRandomValues', <T>(array: T): T => (trip('crypto.getRandomValues() is not seeded'), array));
  for (const name of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest'] as const) {
    lock(globalThis, name, function blocked(): never {
      trip(`${name}() opens a network connection`);
      throw new Error(`crux: ${name} is not available in the simulation`);
    });
  }
  for (const name of ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask'] as const) {
    lock(globalThis, name, () => (trip(`${name}() schedules work outside the simulation`), 0));
  }
  const quiet: Record<string, unknown> = {};
  for (const name of Object.keys(console)) quiet[name] = () => trip(`console.${name}() bypasses masked logging`);
  lock(globalThis, 'console', Object.freeze(quiet));
  lock(globalThis, 'JSON', Object.freeze({ parse: JSON.parse, stringify: JSON.stringify }));

  // --- module hooks --------------------------------------------------------------------
  const zoneOf = (file: string): Zone => classify(config, rel(file));
  const deny = (why: string, importer: string, specifier: string): never => {
    throw new Error(`crux: import denied — ${rel(importer)} imports "${specifier}": ${why}`);
  };
  const findFile = (candidate: string): string | undefined => {
    const tries = [candidate, candidate.replace(/\.js$/, '.ts'), candidate.replace(/\.mjs$/, '.mts'), `${candidate}.ts`, path.join(candidate, 'index.ts')];
    return tries.find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
  };

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const importer = context.parentURL?.startsWith('file:') ? fileURLToPath(context.parentURL) : undefined;
      if (!importer || !inRoot(importer)) return nextResolve(specifier, context);
      if (specifier === PACKAGE || specifier.startsWith(`${PACKAGE}/`)) {
        return { url: INDEX_URL, format: 'module', shortCircuit: true };
      }
      if (isBuiltin(specifier)) return deny('Node built-ins are not available to simulated code', importer, specifier);
      if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('file:')) {
        const wanted = specifier.startsWith('file:') ? fileURLToPath(specifier) : path.resolve(path.dirname(importer), specifier);
        if (!inRoot(wanted)) return deny('target is outside the project', importer, specifier);
        const found = findFile(wanted);
        if (!found) return deny('file not found', importer, specifier);
        const target = fs.realpathSync(found);
        if (!inRoot(target)) return deny('target is outside the project', importer, specifier);
        const from = zoneOf(importer);
        const to = zoneOf(target);
        if (!(MAY_IMPORT[from] ?? []).includes(to)) {
          return deny(`a "${from}" file may not import a "${to}" file`, importer, specifier);
        }
        return { url: pathToFileURL(target).href, format: 'module', shortCircuit: true };
      }
      const pkg = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!;
      if (!config.sandbox.allowPackages.includes(pkg)) {
        return deny('package is not listed in sandbox.allowPackages', importer, specifier);
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (!url.startsWith('file:')) return nextLoad(url, context);
      const file = fileURLToPath(url);
      if (!inRoot(file) || file.includes(`${path.sep}node_modules${path.sep}`)) return nextLoad(url, context);
      const zone = zoneOf(file);
      if (!MAY_IMPORT[zone]) throw new Error(`crux: "${rel(file)}" is in zone "${zone}" and cannot be loaded in the simulation`);
      const pure = zone === 'pure';
      tooling++;
      let source: string;
      try {
        source = instrument(fs.readFileSync(file, 'utf8'), { file: rel(file), cover: pure, mutate: pure && job.mutation }, registry);
      } finally {
        tooling--;
      }
      loaded.add(rel(file));
      return { format: 'module', source, shortCircuit: true };
    },
  });

  // --- load the simulation -------------------------------------------------------------
  const entry = path.join(root, config.sim);
  if (!fs.existsSync(entry)) {
    return { ok: false, error: { kind: 'no_sim', message: `Simulation entry "${config.sim}" does not exist.` } };
  }
  const mod = (await import(pathToFileURL(entry).href)) as Record<string, unknown>;
  const sim = (mod.default ?? mod.sim) as SimDef<unknown>;
  if (brandOf(sim) !== 'sim') {
    return { ok: false, error: { kind: 'bad_sim', message: `"${config.sim}" must default-export defineSim(...).` } };
  }
  const app = sim.app as AppDef<unknown>;

  // --- baseline ------------------------------------------------------------------------
  let seen = 0;
  const base: SimOptions = {
    seeds: config.simulation.seeds,
    steps: config.simulation.steps,
    faultRate: config.simulation.faultRate,
    beforeSeed: () => {
      cx.left = LOOP_BUDGET;
    },
    probe: () => {
      if (trips === seen) return undefined;
      seen = trips;
      return lastTrip;
    },
  };
  const baseline = runSim(sim, base);
  const hitAfterBaseline = cx.c.slice();
  const baselineViolations = violations.slice();
  const digests: Record<number, string> = {};
  for (const [seed, trace] of Object.entries(baseline.traces)) digests[Number(seed)] = trace.digests[trace.digests.length - 1] ?? '';

  // --- mutants -------------------------------------------------------------------------
  const mutants: MutantReport[] = [];
  const lawKills: Record<string, number> = {};
  const counts = { killed: 0, survived: 0, accepted: 0, inert: 0, unreached: 0, skipped: 0 };
  const accepted = new Set(config.accept.map((entry) => entry.mutant));
  const occurrences = new Map<string, number>();
  const fingerprints = registry.mutants.map((site) => {
    const identity = `${site.file}|${site.op}|${site.before}|${site.change}`;
    const ordinal = occurrences.get(identity) ?? 0;
    occurrences.set(identity, ordinal + 1);
    return createHash('sha1').update(`${identity}|${ordinal}`).digest('hex').slice(0, 8);
  });
  const mutantOptions: SimOptions = { ...base, seeds: Math.min(config.mutation.seeds, config.simulation.seeds), stopOnFailure: true };
  const snapshotAt = (seed: number, index: number, active: number): string => {
    let taken = '';
    cx.m = active;
    runSim(sim, { ...mutantOptions, only: seed, onStep: (_s, i, snap) => { if (i === index) taken = snap(); } });
    cx.m = -1;
    return taken;
  };
  const mutationStarted = realNow();
  if (job.mutation && baseline.failures.length === 0) {
    for (const site of registry.mutants) {
      const report = (status: MutantStatus, extra: Partial<MutantReport> = {}): void => {
        counts[status]++;
        mutants.push({ id: site.id, fingerprint: fingerprints[site.id]!, file: site.file, line: site.line, col: site.col, op: site.op, before: site.before, change: site.change, status, ...extra });
      };
      if (!hitAfterBaseline[site.statement]) {
        report('unreached');
        continue;
      }
      if (realNow() - mutationStarted > config.mutation.budgetMs) {
        report('skipped');
        continue;
      }
      cx.m = site.id;
      const run = runSim(sim, mutantOptions);
      cx.m = -1;
      violations.length = baselineViolations.length;
      seen = trips;
      const failure = run.failures[0];
      if (failure) {
        lawKills[failure.law] = (lawKills[failure.law] ?? 0) + 1;
        report('killed', { killedBy: failure.law });
        continue;
      }
      let witness: MutantReport['witness'];
      for (let seed = 1; seed <= mutantOptions.seeds && !witness; seed++) {
        const a = baseline.traces[seed]!;
        const b = run.traces[seed]!;
        if (a.digests[a.digests.length - 1] === b.digests[b.digests.length - 1] && a.digests.length === b.digests.length) continue;
        let step = 0;
        while (step < a.digests.length && a.digests[step] === b.digests[step]) step++;
        const differences = diffJson(snapshotAt(seed, step, -1), snapshotAt(seed, step, site.id));
        witness = { seed, step: step + 1, original: a.steps[step] ?? '(run ended)', mutated: b.steps[step] ?? '(run ended)', differences };
      }
      violations.length = baselineViolations.length;
      seen = trips;
      if (witness) report(accepted.has(fingerprints[site.id]!) ? 'accepted' : 'survived', { witness });
      else report('inert');
    }
  } else {
    for (const site of registry.mutants) {
      counts.skipped++;
      mutants.push({ id: site.id, fingerprint: fingerprints[site.id]!, file: site.file, line: site.line, col: site.col, op: site.op, before: site.before, change: site.change, status: 'skipped' });
    }
  }

  // --- determinism self-check: the same seeds must give the same digests again ---------
  const again = runSim(sim, { ...base, seeds: Math.min(5, base.seeds) });
  let deterministic = true;
  for (const [seed, trace] of Object.entries(again.traces)) {
    if (trace.digests[trace.digests.length - 1] !== digests[Number(seed)]) deterministic = false;
  }

  // --- coverage, including pure files nothing imported ---------------------------------
  const orphanRegistry: Registry = { statements: [], mutants: [] };
  const walk = (dir: string): void => {
    for (const entryName of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entryName.name === 'node_modules' || entryName.name.startsWith('.')) continue;
      const full = path.join(dir, entryName.name);
      if (entryName.isDirectory()) walk(full);
      else if (/\.[cm]?[jt]s$/.test(entryName.name) && !entryName.name.endsWith('.d.ts')) {
        const file = rel(full);
        if (classify(config, file) === 'pure' && !loaded.has(file)) {
          instrument(fs.readFileSync(full, 'utf8'), { file, cover: true, mutate: false }, orphanRegistry);
        }
      }
    }
  };
  tooling++;
  walk(root);
  tooling--;
  const files: Record<string, [number, number, number][]> = {};
  let hit = 0;
  for (const statement of registry.statements) {
    const wasHit = hitAfterBaseline[statement.id] ? 1 : 0;
    hit += wasHit;
    (files[statement.file] ??= []).push([statement.line, statement.endLine, wasHit]);
  }
  for (const statement of orphanRegistry.statements) {
    (files[statement.file] ??= []).push([statement.line, statement.endLine, 0]);
  }
  const statements = registry.statements.length + orphanRegistry.statements.length;

  const decided = counts.killed + counts.survived;
  const siteOf = (id: number): { file: string; line: number } => {
    const statement = registry.statements[id];
    return statement ? { file: statement.file, line: statement.line } : { file: '(outside the pure zone)', line: 0 };
  };
  return {
    ok: true,
    app: {
      name: app.name,
      actions: app.actions.map((a) => ({ name: a.name, about: a.about })),
      laws: app.laws.map((l) => ({ id: l.id, statement: l.statement, when: l.when })),
      clouds: app.clouds.map((c) => ({ name: c.name, ops: c.ops })),
    },
    matrix: policyMatrix(app),
    sim: {
      seeds: baseline.seeds,
      stepsRun: baseline.stepsRun,
      faults: baseline.faults,
      lawEvals: baseline.lawEvals,
      actions: baseline.actions,
      failures: baseline.failures,
      digests,
      traces: baseline.traces,
    },
    purity: baselineViolations.map((v) => ({ what: v.what, ...siteOf(v.at) })),
    deterministic,
    coverage: { statements, hit, files },
    mutation: {
      total: registry.mutants.length,
      ...counts,
      score: decided === 0 ? null : counts.killed / decided,
      lawKills,
      mutants,
    },
    ms: realNow() - started,
  };
}

/** Lists up to five JSON paths where two canonical snapshots differ. */
function diffJson(a: string, b: string): string[] {
  if (!a || !b) return [];
  const out: string[] = [];
  const show = (value: unknown): string => {
    const text = value === undefined ? 'absent' : JSON.stringify(value);
    return text.length > 40 ? `${text.slice(0, 37)}...` : text;
  };
  const walk = (x: unknown, y: unknown, at: string): void => {
    if (out.length >= 5) return;
    const bothObjects = x && y && typeof x === 'object' && typeof y === 'object' && Array.isArray(x) === Array.isArray(y);
    if (!bothObjects) {
      if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${at}: ${show(x)} became ${show(y)}`);
      return;
    }
    const keys = new Set([...Object.keys(x as object), ...Object.keys(y as object)]);
    for (const key of [...keys].sort()) {
      walk((x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key], `${at}.${key}`);
    }
  };
  walk(JSON.parse(a), JSON.parse(b), '');
  return out.map((line) => line.replace(/^\./, ''));
}

let report: RunnerReport;
try {
  report = await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  report = { ok: false, error: { kind: message.startsWith('crux: import denied') ? 'import_denied' : 'load_failed', message } };
}
process.stdout.write(`\n${SENTINEL}${nonce}:${JSON.stringify(report)}\n`);
