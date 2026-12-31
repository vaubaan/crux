/** Turns a sandbox report into gates: each one is a plain yes/no with a reason. */
import { containment, type Containment } from './contain.js';
import { runSandbox } from './sandbox.js';
import type { RunnerReport } from './protocol.js';
import type { CruxConfig } from './zones.js';

export interface Gate {
  readonly id: 'loads' | 'laws' | 'pure' | 'deterministic' | 'not-vacuous' | 'coverage' | 'score' | 'contained';
  readonly ok: boolean;
  readonly detail: string;
}

export interface CheckResult {
  readonly ok: boolean;
  readonly gates: Gate[];
  readonly report: RunnerReport;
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

export function evaluate(report: RunnerReport, config: CruxConfig, mutation: boolean): CheckResult {
  const gates: Gate[] = [];
  if (!report.ok || !report.sim || !report.app || !report.coverage) {
    gates.push({ id: 'loads', ok: false, detail: report.error?.message ?? 'The simulation did not load.' });
    return { ok: false, gates, report, score: null, coverage: null };
  }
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

  const coverage = report.coverage.statements === 0 ? null : report.coverage.hit / report.coverage.statements;
  gates.push({
    id: 'coverage',
    ok: coverage !== null && coverage >= config.gates.minCoverage,
    detail: coverage === null
      ? 'no statement found in the pure zone'
      : `${pct(coverage)} of pure statements ran (${report.coverage.hit}/${report.coverage.statements}), minimum ${pct(config.gates.minCoverage)}`,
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
  return { ok: gates.every((gate) => gate.ok), gates, report, score, coverage };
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
  const result = evaluate(runSandbox({ root: projectDir, config, mutation }), config, mutation);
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
