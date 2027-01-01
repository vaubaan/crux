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
import path from 'node:path';
import { isBuiltin, registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brandOf } from '../core/types.js';
import type { SimDef } from '../sim/engine.js';
import { measure, type Subject } from './measure.js';
import { createCx, instrument, LOOP_BUDGET, type Registry } from './instrument.js';
import { classify, normalize, type Zone } from './zones.js';
import { SENTINEL, type RunnerJob, type RunnerReport } from './protocol.js';

const PACKAGE = '@vaubaan/crux';
/** The verifier's own compiled code. A project may live next to it (this repository's examples do). */
const OWN_CODE = fs.realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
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
  const job = JSON.parse(fs.readFileSync(0, 'utf8')) as RunnerJob;
  nonce = job.nonce ?? '';
  const root = fs.realpathSync(job.root);
  const { config } = job;
  const registry: Registry = { statements: [], mutants: [] };
  const cx = createCx();
  (globalThis as Record<string, unknown>).__cx = cx;

  const rel = (file: string): string => normalize(path.relative(root, file));
  const inRoot = (file: string): boolean => !path.relative(root, file).startsWith('..') && !path.isAbsolute(path.relative(root, file));
  // Project code is what the zones govern. The verifier itself and installed packages may
  // sit under the project root (node_modules), and they are not project code.
  const isProject = (file: string): boolean =>
    inRoot(file) && !file.includes(`${path.sep}node_modules${path.sep}`) && !file.startsWith(OWN_CODE + path.sep);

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
    const message = `crux: import denied — ${rel(importer)} imports "${specifier}": ${why}`;
    // A dynamic import() is refused through a promise the code may never await: record the
    // refusal now, so the verdict does not depend on when Node reports the rejection.
    trip(message);
    throw new Error(message);
  };
  const findFile = (candidate: string): string | undefined => {
    const tries = [candidate, candidate.replace(/\.js$/, '.ts'), candidate.replace(/\.mjs$/, '.mts'), `${candidate}.ts`, path.join(candidate, 'index.ts')];
    return tries.find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
  };

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const importer = context.parentURL?.startsWith('file:') ? fileURLToPath(context.parentURL) : undefined;
      if (!importer || !isProject(importer)) return nextResolve(specifier, context);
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
      if (!isProject(file)) return nextLoad(url, context);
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
  const entry = path.join(root, job.app.sim);
  if (!fs.existsSync(entry)) {
    return { ok: false, error: { kind: 'no_sim', message: `Simulation entry "${job.app.sim}" does not exist.` } };
  }
  const mod = (await import(pathToFileURL(entry).href)) as Record<string, unknown>;
  const sim = (mod.default ?? mod.sim) as SimDef<unknown>;
  if (brandOf(sim) !== 'sim') {
    return { ok: false, error: { kind: 'bad_sim', message: `"${job.app.sim}" must default-export defineSim(...).` } };
  }

  // --- measure -------------------------------------------------------------------------
  let seen = 0;
  let marked = 0;
  const siteOf = (id: number): { file: string; line: number } => {
    const statement = registry.statements[id];
    return statement ? { file: statement.file, line: statement.line } : { file: '(outside the pure zone)', line: 0 };
  };
  const subject: Subject = {
    sim,
    registry,
    activate: (id) => {
      cx.m = id;
    },
    hits: () => cx.c,
    beforeSeed: () => {
      cx.left = LOOP_BUDGET;
    },
    probe: () => {
      if (trips === seen) return undefined;
      seen = trips;
      return lastTrip;
    },
    mark: () => {
      marked = violations.length;
    },
    forget: () => {
      violations.length = marked;
      seen = trips;
    },
    purity: () => violations.slice(0, marked).map((v) => ({ what: v.what, ...siteOf(v.at) })),
    orphans: () => {
      // Pure files nothing imported still count, as uncovered statements.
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
      return orphanRegistry.statements;
    },
    now: realNow,
  };
  return measure(subject, config, job.mutation);
}

let report: RunnerReport;
try {
  report = await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  report = { ok: false, error: { kind: message.startsWith('crux: import denied') ? 'import_denied' : 'load_failed', message } };
}
process.stdout.write(`\n${SENTINEL}${nonce}:${JSON.stringify(report)}\n`);
