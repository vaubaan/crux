/**
 * The measuring loop, shared by every language: baseline runs, mutants, determinism
 * replay and coverage. It only talks to a `Subject`, which hides how the code under
 * test is loaded (TypeScript in this process, Python over a pipe, Rust as WebAssembly).
 */
import { createHash } from 'node:crypto';
import { policyMatrix, type PolicyMatrix } from '../core/kernel.js';
import { runSim, type SimDef, type SimOptions } from '../sim/engine.js';
import type { Registry, StatementSite } from './instrument.js';
import type { MutantReport, MutantStatus, RunnerReport } from './protocol.js';
import type { CruxConfig } from './zones.js';

export interface Subject {
  readonly sim: SimDef<unknown>;
  /** Statements and mutants of the files that were loaded. */
  readonly registry: Registry;
  /** Switches one mutant on, or all of them off with -1. */
  activate(id: number): void;
  /** Hit flag per statement id, for everything that ran so far. */
  hits(): ArrayLike<unknown>;
  beforeSeed(): void;
  /** Describes the ambient authority used since the last call, if any. */
  probe(): string | undefined;
  /** Remembers the purity violations seen so far as "the baseline". */
  mark(): void;
  /** Drops whatever was recorded since `mark` (a mutant's own violations are not ours). */
  forget(): void;
  /** Baseline purity violations, located. */
  purity(): { what: string; file: string; line: number }[];
  /** Statements of pure files nothing loaded. */
  orphans(): StatementSite[];
  matrix?(): PolicyMatrix;
  now(): number;
}

export function measure(subject: Subject, config: CruxConfig, mutation: boolean): RunnerReport {
  const started = subject.now();
  const { sim, registry } = subject;
  const app = sim.app;

  // --- baseline ------------------------------------------------------------------------
  const base: SimOptions = {
    seeds: config.simulation.seeds,
    steps: config.simulation.steps,
    faultRate: config.simulation.faultRate,
    beforeSeed: () => subject.beforeSeed(),
    probe: () => subject.probe(),
  };
  const baseline = runSim(sim, base);
  const hitAfterBaseline = Array.from(subject.hits() as ArrayLike<unknown>);
  subject.mark();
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
    subject.activate(active);
    runSim(sim, { ...mutantOptions, only: seed, onStep: (_s, i, snap) => { if (i === index) taken = snap(); } });
    subject.activate(-1);
    return taken;
  };
  const mutationStarted = subject.now();
  registry.mutants.forEach((site, index) => {
    const report = (status: MutantStatus, extra: Partial<MutantReport> = {}): void => {
      counts[status]++;
      mutants.push({ id: site.id, fingerprint: fingerprints[index]!, file: site.file, line: site.line, col: site.col, op: site.op, before: site.before, change: site.change, status, ...extra });
    };
    if (!mutation || baseline.failures.length > 0) return report('skipped');
    if (!hitAfterBaseline[site.statement]) return report('unreached');
    if (subject.now() - mutationStarted > config.mutation.budgetMs) return report('skipped');
    subject.activate(site.id);
    const run = runSim(sim, mutantOptions);
    subject.activate(-1);
    subject.forget();
    const failure = run.failures[0];
    if (failure) {
      lawKills[failure.law] = (lawKills[failure.law] ?? 0) + 1;
      return report('killed', { killedBy: failure.law });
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
    subject.forget();
    if (witness) return report(accepted.has(fingerprints[index]!) ? 'accepted' : 'survived', { witness });
    return report('inert');
  });

  // --- determinism self-check: the same seeds must give the same digests again ---------
  const again = runSim(sim, { ...base, seeds: Math.min(5, base.seeds) });
  let deterministic = true;
  for (const [seed, trace] of Object.entries(again.traces)) {
    if (trace.digests[trace.digests.length - 1] !== digests[Number(seed)]) deterministic = false;
  }
  subject.forget();

  // --- coverage, including pure files nothing loaded -----------------------------------
  const files: Record<string, [number, number, number][]> = {};
  let hit = 0;
  for (const statement of registry.statements) {
    const wasHit = hitAfterBaseline[statement.id] ? 1 : 0;
    hit += wasHit;
    (files[statement.file] ??= []).push([statement.line, statement.endLine, wasHit]);
  }
  const orphans = subject.orphans();
  for (const statement of orphans) (files[statement.file] ??= []).push([statement.line, statement.endLine, 0]);
  const statements = registry.statements.length + orphans.length;

  const decided = counts.killed + counts.survived;
  return {
    ok: true,
    app: {
      name: app.name,
      actions: app.actions.map((a) => ({ name: a.name, about: a.about })),
      laws: app.laws.map((l) => ({ id: l.id, statement: l.statement, when: l.when })),
      clouds: app.clouds.map((c) => ({ name: c.name, ops: c.ops })),
    },
    matrix: subject.matrix ? subject.matrix() : policyMatrix(app),
    sim: {
      seeds: baseline.seeds,
      stepsRun: baseline.stepsRun,
      faults: baseline.faults,
      environment: baseline.environment,
      lawEvals: baseline.lawEvals,
      actions: baseline.actions,
      failures: baseline.failures,
      digests,
      traces: baseline.traces,
    },
    purity: subject.purity(),
    deterministic,
    coverage: { statements, hit, files },
    mutation: {
      total: registry.mutants.length,
      ...counts,
      score: decided === 0 ? null : counts.killed / decided,
      lawKills,
      mutants,
    },
    ms: subject.now() - started,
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
