/** Turns a sandbox report into gates: each one is a plain yes/no with a reason. */
import { containment, type Containment } from './contain.js';
import { runSandboxes, type AppRun } from './sandbox.js';
import type { MutantReport, MutantStatus, RunnerReport } from './protocol.js';
import type { CruxConfig } from './zones.js';

export type { AppRun } from './sandbox.js';

export interface Gate {
  readonly id: 'loads' | 'laws' | 'pure' | 'deterministic' | 'not-vacuous' | 'coverage' | 'score' | 'contained';
  readonly ok: boolean;
  readonly detail: string;
}

export interface CheckResult {
  readonly ok: boolean;
  readonly gates: Gate[];
  /**
   * With one app, its report. With several, the project's: coverage, mutants and purity over
   * the union of the apps; `app`, `matrix` and `sim` belong to each app and are in `apps`.
   */
  readonly report: RunnerReport;
  /** Each app's own report, in the order of `apps` in the config. */
  readonly apps: AppRun[];
  /** Share of behavior-changing mutants that a law caught (0..1). */
  readonly score: number | null;
  /** Share of pure-zone statements executed by the simulation (0..1). */
  readonly coverage: number | null;
  /** Static view of what lives inside and outside the container. */
  readonly containment?: Containment;
}

const pct = (value: number): string => `${Math.round(value * 100)}%`;

/**
 * What deserves a look without failing a gate. A law that uses pure code checks the code
 * with itself: a mutant there bends the code and the law the same way.
 */
export function warnings(result: Pick<CheckResult, 'containment'>): string[] {
  return (result.containment?.lawImports ?? []).map((entry) => `${entry}: a mutant there changes the code and the law together. Write the check in the law itself.`);
}

/** A place in a source file of the project. */
export interface Location {
  readonly file: string;
  readonly line: number;
}

/** Pure statements the simulation never ran, in file and line order. */
export function uncoveredStatements(report: RunnerReport): Location[] {
  const out: Location[] = [];
  for (const [file, statements] of Object.entries(report.coverage?.files ?? {})) {
    for (const [line, , hit] of statements) if (!hit) out.push({ file, line });
  }
  return out.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

/** The gates each app passes on its own: it loads, its laws hold, it is pure, deterministic and not vacuous. */
function appGates(report: RunnerReport): Gate[] {
  if (!report.ok || !report.sim || !report.app || !report.coverage) {
    return [{ id: 'loads', ok: false, detail: report.error?.message ?? 'The simulation did not load.' }];
  }
  const gates: Gate[] = [];
  const { sim, app } = report;
  gates.push({ id: 'loads', ok: true, detail: `${app.actions.length} actions, ${app.laws.length} laws, ${app.clouds.length} clouds` });

  const failure = sim.failures[0];
  gates.push({
    id: 'laws',
    ok: sim.failures.length === 0,
    detail: failure
      ? `${sim.failures.length} of ${sim.seeds} runs broke a law. First: [${failure.law}] ${failure.reason} (seed ${failure.seed}, step ${failure.step})`
      : `${sim.seeds} runs, ${sim.stepsRun} steps, ${Object.values(sim.faults).reduce((a, b) => a + b, 0)} injected faults${environmentChanges(sim.environment)}, no law broken`,
  });

  const purity = report.purity ?? [];
  gates.push({
    id: 'pure',
    ok: purity.length === 0,
    detail: purity.length === 0 ? 'no clock, randomness, network, timer or console use' : purity.map((v) => `${v.what} at ${v.file}:${v.line}`).join('; '),
  });
  gates.push({
    id: 'deterministic',
    ok: report.deterministic === true,
    detail: report.deterministic ? 'replaying a seed gives the same run' : 'replaying a seed gave a different run (hidden state outside the app state?)',
  });

  const hollow: string[] = [];
  if (app.laws.length === 0) hollow.push('the app declares no law');
  if (sim.stepsRun === 0) hollow.push('the simulation ran zero steps');
  for (const law of app.laws) if (!sim.lawEvals[law.id]) hollow.push(`law "${law.id}" was never evaluated`);
  for (const action of app.actions) {
    if (!sim.actions[action.name]?.applied) hollow.push(`action "${action.name}" never succeeded in any run`);
  }
  gates.push({ id: 'not-vacuous', ok: hollow.length === 0, detail: hollow.length === 0 ? 'every law was evaluated and every action succeeded at least once' : hollow.join('; ') });
  return gates;
}

/** The gates judged once for the project: coverage and score, on the report of the union. */
function projectGates(report: RunnerReport, config: CruxConfig, mutation: boolean): { gates: Gate[]; score: number | null; coverage: number | null } {
  const gates: Gate[] = [];
  const statements = report.coverage?.statements ?? 0;
  const hit = report.coverage?.hit ?? 0;
  const coverage = statements === 0 ? null : hit / statements;
  gates.push({
    id: 'coverage',
    ok: coverage !== null && coverage >= config.gates.minCoverage,
    detail: coverage === null
      ? 'no statement found in the pure zone'
      : `${pct(coverage)} of pure statements ran (${hit}/${statements}), minimum ${pct(config.gates.minCoverage)}`,
  });

  let score: number | null = null;
  if (mutation && report.mutation) {
    const m = report.mutation;
    score = m.score;
    const parts = `${m.killed} caught, ${m.survived} not caught${m.accepted ? `, ${m.accepted} accepted` : ''}, ${m.inert} without effect${m.skipped ? `, ${m.skipped} not evaluated (time budget)` : ''}`;
    gates.push({
      id: 'score',
      ok: score !== null && score >= config.gates.minScore,
      detail: score === null ? `no mutant could be decided (${parts})` : `constraint score ${pct(score)}, minimum ${pct(config.gates.minScore)} (${parts})`,
    });
  }
  return { gates, score, coverage };
}

/** The gates of a project with one app. */
export function evaluate(report: RunnerReport, config: CruxConfig, mutation: boolean): CheckResult {
  return evaluateApps([{ name: report.app?.name ?? '', report }], config, mutation);
}

/**
 * The gates of a project. Each app passes `loads`, `laws`, `pure`, `deterministic` and
 * `not-vacuous` on its own, and the gate names the app that fails it; `coverage` and `score`
 * are judged once, on the union. With one app, every gate reads exactly as it always has.
 */
export function evaluateApps(runs: AppRun[], config: CruxConfig, mutation: boolean): CheckResult {
  const several = runs.length > 1;
  const report = several ? unite(runs) : runs[0]!.report;
  const perApp = runs.map((run) => ({ name: run.name, gates: appGates(run.report) }));
  const loaded = runs.every((run) => run.report.ok && run.report.sim && run.report.app && run.report.coverage);
  const gates: Gate[] = [];
  const ids = loaded ? (['loads', 'laws', 'pure', 'deterministic', 'not-vacuous'] as const) : (['loads'] as const);
  for (const id of ids) {
    const found = perApp.map(({ name, gates: own }) => ({ name, gate: own.find((gate) => gate.id === id) })).filter((entry) => entry.gate);
    if (!several) {
      gates.push(found[0]!.gate!);
      continue;
    }
    const failing = found.filter((entry) => !entry.gate!.ok);
    const shown = failing.length > 0 ? failing : found;
    gates.push({ id, ok: failing.length === 0, detail: shown.map((entry) => `[${entry.name}] ${entry.gate!.detail}`).join('; ') });
  }
  if (!loaded) return { ok: false, gates, report, apps: runs, score: null, coverage: null };
  const judged = projectGates(report, config, mutation);
  gates.push(...judged.gates);
  return { ok: gates.every((gate) => gate.ok), gates, report, apps: runs, score: judged.score, coverage: judged.coverage };
}

/** Which result of a mutant wins when two apps reached it: a catch, then a difference, then the rest. */
const STRONGEST: readonly MutantStatus[] = ['killed', 'survived', 'accepted', 'inert', 'skipped', 'unreached'];

/**
 * The project's report, over every app. A statement is one place in one file: it ran when one
 * app ran it. A mutant is one fingerprint: caught when one app's laws caught it; otherwise not
 * caught when one app saw a difference; otherwise without effect. A file only one app loads
 * is counted once, from that app, and not as "never loaded" by the others.
 */
export function unite(runs: AppRun[]): RunnerReport {
  const reports = runs.map((run) => run.report);
  // Two statements can span the same lines: each one is its span and its rank among them.
  const files: Record<string, [number, number, number][]> = {};
  const seen = new Map<string, [number, number, number]>();
  for (const report of reports) {
    for (const [file, statements] of Object.entries(report.coverage?.files ?? {})) {
      const into = (files[file] ??= []);
      const rank = new Map<string, number>();
      for (const [line, endLine, hit] of statements) {
        const span = `${line}:${endLine}`;
        const nth = rank.get(span) ?? 0;
        rank.set(span, nth + 1);
        const key = `${file}|${span}|${nth}`;
        const there = seen.get(key);
        if (!there) {
          const statement: [number, number, number] = [line, endLine, hit];
          seen.set(key, statement);
          into.push(statement);
        } else if (hit) {
          there[2] = 1;
        }
      }
    }
  }
  let statements = 0;
  let hit = 0;
  for (const list of Object.values(files)) {
    list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    statements += list.length;
    hit += list.filter((statement) => statement[2]).length;
  }

  const byFingerprint = new Map<string, MutantReport>();
  for (const report of reports) {
    for (const mutant of report.mutation?.mutants ?? []) {
      const kept = byFingerprint.get(mutant.fingerprint);
      if (!kept || STRONGEST.indexOf(mutant.status) < STRONGEST.indexOf(kept.status)) byFingerprint.set(mutant.fingerprint, mutant);
    }
  }
  const mutants = [...byFingerprint.values()];
  const counts = { killed: 0, survived: 0, accepted: 0, inert: 0, unreached: 0, skipped: 0 };
  const lawKills: Record<string, number> = {};
  for (const mutant of mutants) {
    counts[mutant.status]++;
    if (mutant.killedBy) lawKills[mutant.killedBy] = (lawKills[mutant.killedBy] ?? 0) + 1;
  }
  const decided = counts.killed + counts.survived;
  const mutated = reports.some((report) => report.mutation);

  const purity: NonNullable<RunnerReport['purity']> = [];
  for (const report of reports) {
    for (const found of report.purity ?? []) {
      if (!purity.some((p) => p.what === found.what && p.file === found.file && p.line === found.line)) purity.push(found);
    }
  }
  return {
    ok: reports.every((report) => report.ok),
    purity,
    deterministic: reports.every((report) => report.deterministic === true),
    coverage: { statements, hit, files },
    ...(mutated ? { mutation: { total: mutants.length, ...counts, score: decided === 0 ? null : counts.killed / decided, lawKills, mutants } } : {}),
    ms: reports.reduce((sum, report) => sum + (report.ms ?? 0), 0),
  };
}

/** The static part of a check: nothing is run, only imports and line counts are read. */
export function containedGate(projectDir: string, config: CruxConfig): { gate: Gate; containment: Containment } {
  const found = containment(projectDir, config);
  const total = Object.values(found.lines).reduce((a, b) => a + b, 0) || 1;
  const share = (...zones: string[]): string => pct(zones.reduce((sum, zone) => sum + (found.lines[zone] ?? 0), 0) / total);
  const gate: Gate = {
    id: 'contained',
    ok: found.bypass.length === 0,
    detail: found.bypass.length === 0
      ? `no code outside the container reaches the logic directly; source lines: ${share('pure')} verified, ${share('spec', 'sim')} rules and simulation, ${share('edge')} edge, ${share('unknown')} outside every zone`
      : `code outside the container reaches the logic without going through the app: ${found.bypass.join('; ')}`,
  };
  return { gate, containment: found };
}

export function runCheck(projectDir: string, config: CruxConfig, mutation = true): CheckResult {
  const result = evaluateApps(runSandboxes({ root: projectDir, config, mutation }), config, mutation);
  if (!result.report.ok) return result;
  const { gate, containment: found } = containedGate(projectDir, config);
  const gates = [...result.gates, gate];
  return { ...result, gates, ok: gates.every((entry) => entry.ok), containment: found };
}

/** ", 12 environment changes" when the outside world moved, nothing otherwise. */
function environmentChanges(counts: Record<string, number> | undefined): string {
  const total = Object.values(counts ?? {}).reduce((a, b) => a + b, 0);
  return total === 0 ? '' : `, ${total} environment change${total === 1 ? '' : 's'}`;
}
