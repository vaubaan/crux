/**
 * `crux pr`: decides who must look at a change, from evidence rather than from a label.
 *
 *   1. list the changed files (renames disabled) and put each one in its zone
 *   2. read the rules from the BASE commit, so a change cannot loosen its own rules
 *   3. run base and head in separate sandboxes with the same seeds
 *   4. compare: behavior (differential replay), diff coverage, constraint score, policy matrix
 *   5. route: auto / review / human / blocked
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { containedGate, runCheck, uncoveredStatements, warnings, type AppRun, type CheckResult, type Gate, type Location } from './check.js';
import { cacheDir } from './rust.js';
import type { MutantReport, RunnerReport } from './protocol.js';
import { classify, loadConfig, normalize, parseConfig, strictest, ZONE_ROUTE, type CruxConfig, type Route, type Zone } from './zones.js';

export type Verdict = Route | 'blocked';

export interface Reason {
  readonly en: string;
  readonly fr: string;
}

export interface ChangedFile {
  readonly path: string;
  readonly status: 'added' | 'modified' | 'deleted';
  readonly zone: Zone;
  readonly route: Route;
}

/** An open question absent from the base. `fingerprint` survives line moves; the rest locates it on the head. */
export interface NewQuestion {
  readonly fingerprint: string;
  readonly file: string;
  readonly line: number;
  /** Mutation operator, e.g. "boundary" or "empty-list". */
  readonly op: string;
  /** Source text the defect replaces, and what it becomes. */
  readonly before: string;
  readonly change: string;
}

export interface Evidence {
  readonly schema: 'crux-evidence/1';
  readonly project: string;
  readonly base: { ref: string; commit: string };
  /** Where the rules came from. `head` only when the base has no crux.config.json yet. */
  readonly rulesFrom: 'base' | 'head';
  /** False when no simulated file changed: nothing was run, the verdict follows from the zones. */
  readonly simulated: boolean;
  /** True when the result of the base commit came from the local cache. */
  readonly baseCached: boolean;
  readonly verdict: Verdict;
  /** Strictest route required by the zones of the changed files alone. */
  readonly floor: Route;
  readonly reasons: Reason[];
  readonly files: ChangedFile[];
  readonly gates: Gate[];
  /** With several apps, the first app whose behavior changed, or the summary over the apps. */
  readonly behavior: Behavior;
  readonly diffCoverage: { lines: number; covered: number; uncovered: { file: string; line: number }[] };
  /** `lost`: mutants caught on the base, at code still there, that the head no longer catches. */
  readonly score: { head: number | null; base: number | null; lost: NewQuestion[] };
  readonly coverage: {
    head: number | null;
    base: number | null;
    /** Pure statements that never ran, on each side. */
    uncovered: { head: Location[]; base: Location[] };
    /** Statements that ran on the base and no longer run on the head, at their head line. */
    lost: Location[];
  };
  /** Settings the head made stronger than the base's; both sides ran with them. */
  readonly strengthened: { setting: string; base: number; head: number }[];
  /** Behavior changes no law noticed. Each one is a question for a human. */
  readonly questions: MutantReport[];
  /** Questions that did not exist on the base, with where they are and what the defect changes. */
  readonly newQuestions: NewQuestion[];
  /** What deserves a look in the head without changing the verdict: a law that uses pure code. */
  readonly warnings: string[];
  /** `matrix` is the app's with one app; with several, each app's is in `apps`, and each change names its app. */
  readonly policy: { matrix: RunnerReport['matrix']; changes: PolicyChange[] };
  readonly app: RunnerReport['app'];
  /** Only with several apps: each head app, compared with the base app of the same name. */
  readonly apps?: { name: string; behavior: Behavior; matrix: RunnerReport['matrix'] }[];
  /** Only when the change adds or removes an app: their names. */
  readonly appsChanged?: { added: string[]; removed: string[] };
  readonly ms: number;
}

export interface Behavior {
  status: 'identical' | 'different' | 'no-base' | 'not-run';
  /** First step where base and head disagree; `app` names the app when the project has several. */
  firstDifference?: { app?: string; seed: number; step: number; base: string; head: string };
}

export interface PolicyChange {
  /** Only when the project has several apps. */
  readonly app?: string;
  readonly action: string;
  readonly persona: string;
  readonly base: string;
  readonly head: string;
}

function git(cwd: string, args: string[], allowFailure = false): string {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) {
    if (allowFailure) return '';
    throw new Error(`git ${args.join(' ')} failed: ${(res.stderr || res.stdout).trim()}`);
  }
  return res.stdout;
}

function listChanges(projectDir: string, base: string): { path: string; status: ChangedFile['status'] }[] {
  const out = new Map<string, ChangedFile['status']>();
  const names = git(projectDir, ['diff', '--no-renames', '--name-status', '--relative', base, '--', '.']);
  for (const line of names.split('\n')) {
    const [code, file] = line.split('\t');
    if (!code || !file) continue;
    out.set(normalize(file), code.startsWith('A') ? 'added' : code.startsWith('D') ? 'deleted' : 'modified');
  }
  for (const file of git(projectDir, ['ls-files', '--others', '--exclude-standard']).split('\n')) {
    if (file) out.set(normalize(file), 'added');
  }
  return [...out]
    .filter(([file]) => !file.startsWith('crux-out/'))
    .map(([file, status]) => ({ path: file, status }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** Line numbers (in the head version) touched by the change. */
function changedLines(projectDir: string, base: string, file: string, status: ChangedFile['status']): number[] {
  const abs = path.join(projectDir, file);
  if (status === 'deleted' || !fs.existsSync(abs)) return [];
  const diff = git(projectDir, ['diff', '--no-renames', '-U0', '--relative', base, '--', file], true);
  if (!diff.trim()) {
    return fs.readFileSync(abs, 'utf8').split('\n').map((_line, i) => i + 1);
  }
  const lines: number[] = [];
  for (const match of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    for (let i = 0; i < count; i++) lines.push(start + i);
  }
  return lines;
}

function extractBase(gitRoot: string, commit: string, prefix: string): { dir: string; cleanup: () => void } {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-base-'));
  const tar = path.join(tmp, 'base.tar');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  const args = ['archive', '--format=tar', '-o', tar, commit];
  if (prefix) args.push(prefix);
  git(gitRoot, args);
  const untar = spawnSync('tar', ['-xf', tar, '-C', repo], { encoding: 'utf8' });
  if (untar.status !== 0) throw new Error(`tar failed: ${untar.stderr}`);
  return { dir: path.join(repo, prefix), cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

function compareBehavior(base: RunnerReport, head: RunnerReport): Behavior {
  const a = base.sim!;
  const b = head.sim!;
  for (let seed = 1; seed <= Math.max(a.seeds, b.seeds); seed++) {
    if (a.digests[seed] === b.digests[seed] && a.digests[seed] !== undefined) continue;
    const ta = a.traces[seed];
    const tb = b.traces[seed];
    let step = 0;
    while (ta && tb && step < ta.digests.length && ta.digests[step] === tb.digests[step]) step++;
    return {
      status: 'different',
      firstDifference: { seed, step: step + 1, base: ta?.steps[step] ?? '(run ended)', head: tb?.steps[step] ?? '(run ended)' },
    };
  }
  return { status: 'identical' };
}

function matrixChanges(base: RunnerReport['matrix'], head: RunnerReport['matrix']): PolicyChange[] {
  const changes: PolicyChange[] = [];
  if (!head || !base) return changes;
  for (const action of new Set([...head.actions, ...base.actions])) {
    for (const persona of new Set([...head.personas, ...base.personas])) {
      const before = base.cells[action]?.[persona] ?? '(absent)';
      const after = head.cells[action]?.[persona] ?? '(absent)';
      if (before !== after) changes.push({ action, persona, base: before, head: after });
    }
  }
  return changes;
}

/** Each head app against the base app of the same name. */
function compareApps(baseRuns: AppRun[] | undefined, headRuns: AppRun[]): { name: string; behavior: Behavior; matrix: RunnerReport['matrix']; changes: PolicyChange[]; added: string[] }[] {
  // One app on each side: they are the same app, whatever its name (as before several apps existed).
  const single = baseRuns?.length === 1 && headRuns.length === 1;
  return headRuns.map(({ name, report }) => {
    const before = (single ? baseRuns[0] : baseRuns?.find((run) => run.name === name))?.report;
    const behavior: Behavior = before?.ok && before.sim && report.ok && report.sim ? compareBehavior(before, report) : { status: 'no-base' };
    const added = before?.matrix ? (report.matrix?.actions ?? []).filter((action) => !before.matrix!.actions.includes(action)) : before ? [] : [...(report.matrix?.actions ?? [])];
    return { name, behavior, matrix: report.matrix, changes: matrixChanges(before?.matrix, report.matrix), added };
  });
}

function uncoveredLines(report: RunnerReport, file: string, lines: number[]): { executable: number; uncovered: number[] } {
  const statements = report.coverage?.files[file] ?? [];
  let executable = 0;
  const uncovered: number[] = [];
  for (const line of lines) {
    let best: [number, number, number] | undefined;
    for (const statement of statements) {
      if (line < statement[0] || line > statement[1]) continue;
      if (!best || statement[1] - statement[0] < best[1] - best[0]) best = statement;
    }
    if (!best) continue;
    executable++;
    if (!best[2]) uncovered.push(line);
  }
  return { executable, uncovered };
}

/** Maps a line of the base version of a file to the same line in the head version; undefined if it changed. */
function lineMap(projectDir: string, base: string, file: string): (line: number) => number | undefined {
  return lineMapFromDiff(git(projectDir, ['diff', '--no-renames', '-U0', '--relative', base, '--', file], true));
}

/** The same, from the text of a `git diff -U0` of one file. */
export function lineMapFromDiff(diff: string): (line: number) => number | undefined {
  const hunks = [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/gm)].map((match) => ({
    start: Number(match[1]),
    removed: match[2] === undefined ? 1 : Number(match[2]),
    added: match[3] === undefined ? 1 : Number(match[3]),
  }));
  return (line) => {
    let delta = 0;
    for (const hunk of hunks) {
      if (hunk.removed === 0) {
        // Lines inserted after base line `start`.
        if (line > hunk.start) delta += hunk.added;
        continue;
      }
      if (line < hunk.start) break;
      if (line < hunk.start + hunk.removed) return undefined;
      delta += hunk.added - hunk.removed;
    }
    return line + delta;
  };
}

/** Statements that ran on the base and, at the same place in the head, no longer run. */
/** Mutants that exist on both sides, caught on the base, and no longer caught on the head. */
function lostCatches(baseReport: RunnerReport, headReport: RunnerReport): NewQuestion[] {
  const caught = new Set((baseReport.mutation?.mutants ?? []).filter((m) => m.status === 'killed').map((m) => m.fingerprint));
  return (headReport.mutation?.mutants ?? [])
    .filter((m) => caught.has(m.fingerprint) && (m.status === 'survived' || m.status === 'unreached'))
    .map(({ fingerprint, file, line, op, before, change }) => ({ fingerprint, file, line, op, before, change }));
}

function lostStatements(projectDir: string, base: string, files: ChangedFile[], baseReport: RunnerReport, headReport: RunnerReport): Location[] {
  const lost: Location[] = [];
  const status = new Map(files.map((file) => [file.path, file.status]));
  for (const [file, statements] of Object.entries(baseReport.coverage?.files ?? {})) {
    if (status.get(file) === 'deleted') continue;
    const map = status.has(file) ? lineMap(projectDir, base, file) : (line: number) => line;
    const head = headReport.coverage?.files[file] ?? [];
    for (const [line, endLine, hit] of statements) {
      if (!hit) continue;
      const [from, to] = [map(line), map(endLine)];
      if (from === undefined || to === undefined) continue;
      const there = head.find((statement) => statement[0] === from && statement[1] === to);
      if (there && !there[2]) lost.push({ file, line: from });
    }
  }
  return lost.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

/** Settings a change may make stronger, never weaker. */
const STRONGER: readonly [string, (config: CruxConfig) => number][] = [
  ['simulation.seeds', (c) => c.simulation.seeds],
  ['simulation.steps', (c) => c.simulation.steps],
  ['mutation.seeds', (c) => c.mutation.seeds],
  ['mutation.budgetMs', (c) => c.mutation.budgetMs],
  ['gates.minScore', (c) => c.gates.minScore],
  ['gates.minCoverage', (c) => c.gates.minCoverage],
];

/**
 * The base's rules, with every number the head raised taken from the head. More seeds, more
 * steps, a larger mutation budget or higher thresholds only make the evidence stronger. The
 * fault rate is not among them: more faults reach the ordinary paths less often.
 */
export function strengthen(base: CruxConfig, head: CruxConfig): { config: CruxConfig; strengthened: Evidence['strengthened'] } {
  const strengthened: Evidence['strengthened'] = [];
  for (const [setting, read] of STRONGER) {
    if (read(head) > read(base)) strengthened.push({ setting, base: read(base), head: read(head) });
  }
  const raised = (setting: string, value: number): number => strengthened.find((s) => s.setting === setting)?.head ?? value;
  const config: CruxConfig = {
    ...base,
    simulation: { ...base.simulation, seeds: raised('simulation.seeds', base.simulation.seeds), steps: raised('simulation.steps', base.simulation.steps) },
    mutation: { seeds: raised('mutation.seeds', base.mutation.seeds), budgetMs: raised('mutation.budgetMs', base.mutation.budgetMs) },
    gates: { minScore: raised('gates.minScore', base.gates.minScore), minCoverage: raised('gates.minCoverage', base.gates.minCoverage) },
  };
  return { config, strengthened };
}

const pct = (value: number | null): string => (value === null ? 'n/a' : `${Math.round(value * 100)}%`);

const VERSION = (JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8')) as { version: string }).version;

/** Zones whose files the sandbox never loads: changing only these cannot change what the simulation computes. */
const UNSIMULATED: readonly Zone[] = ['docs', 'edge', 'unknown'];

/**
 * The result of a commit never changes: it is kept, keyed by everything it depends on.
 * The cache is written by this process, never by project code.
 */
function cached(key: string[], enabled: boolean, compute: () => CheckResult | undefined): { result: CheckResult | undefined; hit: boolean } {
  const file = path.join(cacheDir(), 'base', `${createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 32)}.json`);
  if (enabled && fs.existsSync(file)) {
    try {
      return { result: JSON.parse(fs.readFileSync(file, 'utf8')) as CheckResult, hit: true };
    } catch {
      // an unreadable entry is computed again
    }
  }
  const result = compute();
  if (enabled && result) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(result));
      fs.renameSync(`${file}.tmp`, file);
      // Keep the most recent entries only.
      const entries = fs.readdirSync(path.dirname(file)).map((name) => path.join(path.dirname(file), name));
      const byAge = entries.map((entry) => ({ entry, at: fs.statSync(entry).mtimeMs })).sort((a, b) => b.at - a.at);
      for (const old of byAge.slice(40)) fs.rmSync(old.entry, { force: true });
    } catch {
      // the cache is an optimization: a read-only disk changes nothing else
    }
  }
  return { result, hit: false };
}

export function runPr(opts: { projectDir: string; base: string; mutation?: boolean; cache?: boolean; full?: boolean }): Evidence {
  const started = Date.now();
  const projectDir = fs.realpathSync(opts.projectDir);
  const gitRoot = fs.realpathSync(git(projectDir, ['rev-parse', '--show-toplevel']).trim());
  const prefix = normalize(path.relative(gitRoot, projectDir));
  const mergeBase = git(projectDir, ['merge-base', opts.base, 'HEAD'], true).trim() || git(projectDir, ['rev-parse', opts.base]).trim();
  const mutation = opts.mutation !== false;

  // Rules come from the base commit: a change cannot reclassify its own files.
  const baseConfigText = git(gitRoot, ['show', `${mergeBase}:${prefix ? `${prefix}/` : ''}crux.config.json`], true);
  const rulesFrom: Evidence['rulesFrom'] = baseConfigText ? 'base' : 'head';
  let config: CruxConfig = baseConfigText ? parseConfig(baseConfigText) : loadConfig(projectDir);
  // A change may strengthen the evidence in the same change: more seeds or steps, higher thresholds.
  let strengthened: Evidence['strengthened'] = [];
  let headApps = config.apps;
  if (baseConfigText) {
    let headConfig: CruxConfig | undefined;
    try {
      headConfig = loadConfig(projectDir);
    } catch {
      headConfig = undefined; // a broken or missing config in the head changes nothing here
    }
    if (headConfig) ({ config, strengthened } = strengthen(config, headConfig));
    // The head runs the apps its own config lists: an app added is verified, an app removed is
    // not. Either one changes crux.config.json, in the control zone: a human decides anyway.
    if (headConfig) headApps = headConfig.apps;
  }

  const files: ChangedFile[] = listChanges(projectDir, mergeBase).map((change) => {
    const zone = classify(config, change.path);
    return { ...change, zone, route: ZONE_ROUTE[zone] };
  });
  const floor = strictest(files.map((file) => file.route));

  // Nothing the sandbox loads has changed: the simulation would compute what it computed
  // on the base. Only the static containment check still has something to say.
  const simulated = opts.full === true || rulesFrom !== 'base' || !files.every((file) => UNSIMULATED.includes(file.zone));
  let head: CheckResult;
  let base: CheckResult | undefined;
  let baseCached = false;
  if (!simulated) {
    const { gate, containment } = containedGate(projectDir, config);
    head = { ok: gate.ok, gates: [gate], report: { ok: true }, apps: [], score: null, coverage: null, containment };
  } else {
    head = runCheck(projectDir, { ...config, apps: headApps }, mutation);
    if (rulesFrom === 'base') {
      const found = cached([VERSION, process.version, mergeBase, prefix, JSON.stringify(config), String(mutation)], opts.cache !== false, () => {
        const extracted = extractBase(gitRoot, mergeBase, prefix);
        try {
          if (!config.apps.every((app) => fs.existsSync(path.join(extracted.dir, app.sim)))) return undefined;
          const result = runCheck(extracted.dir, config, mutation);
          return result.report.ok ? result : undefined;
        } finally {
          extracted.cleanup();
        }
      });
      base = found.result;
      baseCached = found.hit;
    }
  }

  const reasons: Reason[] = [];
  let blocked = false;
  for (const gate of head.gates) {
    if (gate.ok) continue;
    blocked = true;
    reasons.push({ en: `Gate "${gate.id}" failed: ${gate.detail}`, fr: `La porte « ${gate.id} » échoue : ${gate.detail}` });
  }

  // Ratchets: a change may not quietly make the evidence weaker than it was, on the code that
  // exists on both sides. Code deleted with its mutants and statements weakens nothing: the
  // ratios stay in the evidence, for information. Weakening by editing the simulation is
  // blocked; otherwise a human decides.
  const touchesSim = files.some((file) => file.zone === 'sim');
  const lost = base && head.report.ok ? lostStatements(projectDir, mergeBase, files, base.report, head.report) : [];
  const uncaught = base && head.report.ok ? lostCatches(base.report, head.report) : [];
  const weaker = lost.length > 0 || uncaught.length > 0;
  if (uncaught.length > 0) {
    const where = uncaught.slice(0, 3).map((m) => `${m.file}:${m.line}`).join(', ') + (uncaught.length > 3 ? ', ...' : '');
    reasons.push({
      en: `${uncaught.length} mutant(s) the laws caught on the base are no longer caught: ${where}.`,
      fr: `${uncaught.length} mutant(s) détecté(s) par les lois sur la base ne le sont plus : ${where}.`,
    });
  }
  const ratioDropped =
    (base && head.score !== null && base.score !== null && head.score < base.score - 1e-9) ||
    (base && head.coverage !== null && base.coverage !== null && head.coverage < base.coverage - 0.005);
  if (ratioDropped && !weaker && base) {
    reasons.push({
      en: `The score went from ${pct(base.score)} to ${pct(head.score)} and coverage from ${pct(base.coverage)} to ${pct(head.coverage)}, with nothing lost on the code both sides share: deleted code weakens nothing.`,
      fr: `Le score passe de ${pct(base.score)} à ${pct(head.score)} et la couverture de ${pct(base.coverage)} à ${pct(head.coverage)}, sans rien perdre sur le code commun aux deux côtés : du code supprimé n'affaiblit rien.`,
    });
  }
  // New actions must be added to the simulation, and they share its step budget with the old
  // ones: the loss is then a cost a human weighs, not a way to hide weaker evidence.
  const several = head.apps.length > 1 || (base?.apps.length ?? 0) > 1;
  const compared = simulated && head.report.ok ? compareApps(base?.apps, head.apps) : [];
  const added = base ? compared.flatMap((app) => app.added) : [];
  if (weaker && touchesSim && added.length === 0) {
    blocked = true;
    reasons.push({
      en: 'The simulation itself was edited in the same change: weakening the evidence this way is not allowed.',
      fr: "La simulation elle-même est modifiée dans le même changement : affaiblir les preuves de cette façon n'est pas permis.",
    });
  }
  if (lost.length > 0) {
    const where = lost.slice(0, 3).map((l) => `${l.file}:${l.line}`).join(', ') + (lost.length > 3 ? ', ...' : '');
    reasons.push({
      en: `${lost.length} statement(s) that ran on the base no longer run: ${where}.`,
      fr: `${lost.length} instruction(s) exécutée(s) sur la base ne le sont plus : ${where}.`,
    });
  }

  const behavior: Behavior = !simulated ? { status: 'not-run' } : !base || !head.report.ok ? { status: 'no-base' } : summary(compared, several);

  let lines = 0;
  const uncovered: { file: string; line: number }[] = [];
  if (head.report.ok) {
    for (const file of files) {
      if (file.zone !== 'pure' || file.status === 'deleted') continue;
      const result = uncoveredLines(head.report, file.path, changedLines(projectDir, mergeBase, file.path, file.status));
      lines += result.executable;
      for (const line of result.uncovered) uncovered.push({ file: file.path, line });
    }
  }

  const questions = (head.report.mutation?.mutants ?? []).filter((mutant) => mutant.status === 'survived');
  const known = new Set((base?.report.mutation?.mutants ?? []).filter((m) => m.status === 'survived' || m.status === 'accepted').map((m) => m.fingerprint));
  const newQuestions: NewQuestion[] = base
    ? questions.filter((q) => !known.has(q.fingerprint)).map(({ fingerprint, file, line, op, before, change }) => ({ fingerprint, file, line, op, before, change }))
    : [];

  const changes: PolicyChange[] = compared.flatMap((app) => (several ? app.changes.map((change) => ({ app: app.name, ...change })) : app.changes));
  const headMatrix = several ? undefined : head.report.matrix;
  const baseNames = (base?.apps ?? []).map((run) => run.name);
  const headNames = head.apps.map((run) => run.name);
  const appsChanged = base && simulated && several
    ? { added: headNames.filter((name) => !baseNames.includes(name)), removed: baseNames.filter((name) => !headNames.includes(name)) }
    : { added: [], removed: [] };

  // Routing: start from the zones, then let the evidence raise the bar. It never lowers it.
  let route: Route = floor;
  const count = (zone: Zone): number => files.filter((file) => file.zone === zone).length;
  const say = (n: number, en: string, fr: string): void => {
    if (n > 0) reasons.push({ en: `${n} ${en}`, fr: `${n} ${fr}` });
  };
  say(count('control'), 'changed file(s) control the pipeline or the agents (control zone): a human decides.', 'fichier(s) modifié(s) pilotent la CI ou les agents (zone control) : un humain décide.');
  say(count('spec'), 'changed file(s) define laws, permissions, contracts or wiring (spec zone): a human decides.', 'fichier(s) modifié(s) définissent lois, permissions, contrats ou câblage (zone spec) : un humain décide.');
  say(count('unknown'), 'changed file(s) belong to no zone: a human decides, or classify them in crux.config.json.', "fichier(s) modifié(s) n'appartiennent à aucune zone : un humain décide, ou classez-les dans crux.config.json.");
  say(count('edge'), 'changed file(s) talk to the outside world (edge zone): the simulation does not see them, so they are reviewed.', 'fichier(s) modifié(s) parlent au monde extérieur (zone edge) : la simulation ne les voit pas, ils sont donc relus.');
  say(count('sim'), 'changed file(s) shape the simulation itself (sim zone): reviewed, and the evidence may not weaken.', 'fichier(s) modifié(s) façonnent la simulation elle-même (zone sim) : relus, et les preuves ne peuvent pas s’affaiblir.');
  if (weaker && touchesSim && added.length > 0) {
    route = 'human';
    reasons.push({
      en: `The change adds ${added.length} action(s) (${added.join(', ')}) and edits the simulation to reach them: a human reviews the new scenarios and accepts the weaker evidence, or asks for more steps.`,
      fr: `Le changement ajoute ${added.length} action(s) (${added.join(', ')}) et modifie la simulation pour les atteindre : un humain relit les nouveaux scénarios et accepte des preuves plus faibles, ou demande plus de pas.`,
    });
  }
  if (strengthened.length > 0) {
    const what = strengthened.map((s) => `${s.setting} ${s.base} → ${s.head}`).join(', ');
    reasons.push({
      en: `The change strengthens the rules (${what}): base and head both ran with them.`,
      fr: `Le changement renforce les règles (${what}) : la base et la tête ont toutes deux tourné avec.`,
    });
  }
  if (weaker && !touchesSim) {
    route = 'human';
    reasons.push({
      en: 'A human decides whether to add a law or to accept the weaker evidence.',
      fr: "Un humain décide s'il faut ajouter une loi ou accepter des preuves plus faibles.",
    });
  }
  if (rulesFrom === 'head') {
    route = 'human';
    reasons.push({ en: 'The base has no crux.config.json yet: the rules themselves are new, a human approves them.', fr: "La base n'a pas encore de crux.config.json : les règles elles-mêmes sont nouvelles, un humain les approuve." });
  }
  if (changes.length > 0) {
    route = 'human';
    reasons.push({ en: `Who-may-do-what changed in ${changes.length} place(s).`, fr: `La matrice des permissions change à ${changes.length} endroit(s).` });
  }
  if (appsChanged.added.length > 0 || appsChanged.removed.length > 0) {
    const en = [appsChanged.added.length ? `adds the app(s) ${appsChanged.added.join(', ')}` : '', appsChanged.removed.length ? `removes the app(s) ${appsChanged.removed.join(', ')}` : ''];
    const fr = [appsChanged.added.length ? `ajoute ${appsChanged.added.join(', ')}` : '', appsChanged.removed.length ? `retire ${appsChanged.removed.join(', ')}` : ''];
    reasons.push({
      en: `The change ${en.filter(Boolean).join(' and ')}: only the apps on both sides are compared.`,
      fr: `Le changement ${fr.filter(Boolean).join(' et ')} (apps) : seules les apps présentes des deux côtés sont comparées.`,
    });
  }
  const seeds = (head.apps[0]?.report.sim ?? head.report.sim)?.seeds ?? config.simulation.seeds;
  if (route === 'auto' && count('pure') > 0) {
    if (behavior.status === 'no-base') {
      route = 'review';
      reasons.push({ en: 'No simulation on the base to compare with.', fr: 'Aucune simulation sur la base à laquelle se comparer.' });
    } else if (behavior.status === 'different') {
      route = 'review';
      const d = behavior.firstDifference!;
      reasons.push({
        en: `Behavior changed${d.app ? ` in ${d.app}` : ''} (seed ${d.seed}, step ${d.step}): "${d.base}" became "${d.head}".`,
        fr: `Le comportement change${d.app ? ` dans ${d.app}` : ''} (graine ${d.seed}, étape ${d.step}) : « ${d.base} » devient « ${d.head} ».`,
      });
    } else if (uncovered.length > 0) {
      route = 'review';
      reasons.push({
        en: `${uncovered.length} changed line(s) never ran in the simulation (first: ${uncovered[0]!.file}:${uncovered[0]!.line}), so "identical behavior" says nothing about them.`,
        fr: `${uncovered.length} ligne(s) modifiée(s) n'ont jamais été exécutées en simulation (première : ${uncovered[0]!.file}:${uncovered[0]!.line}) : « comportement identique » ne dit rien sur elles.`,
      });
    } else {
      reasons.push({
        en: `Behavior is identical to the base on ${seeds} runs${several ? ` of each app` : ''} and every changed line ran.`,
        fr: `Comportement identique à la base sur ${seeds} exécutions${several ? ` de chaque app` : ''}, et chaque ligne modifiée a été exécutée.`,
      });
    }
  }
  if (newQuestions.length > 0 && route === 'auto') route = 'review';
  if (newQuestions.length > 0) {
    reasons.push({ en: `${newQuestions.length} new behavior(s) no law covers.`, fr: `${newQuestions.length} nouveau(x) comportement(s) qu'aucune loi ne couvre.` });
  }
  const warned = warnings(head);
  for (const entry of head.containment?.lawImports ?? []) {
    reasons.push({
      en: `Warning: ${entry}. A mutant there changes the code and the law together.`,
      fr: `Attention : ${entry.replace(' uses the module ', ' utilise le module ').replace(' uses ', ' utilise ').replace(' from ', ' de ')}. Un mutant y change le code et la loi ensemble.`,
    });
  }
  if (files.length === 0) reasons.push({ en: 'No file changed.', fr: 'Aucun fichier modifié.' });
  if (!simulated && files.length > 0) {
    reasons.push({
      en: 'No file the simulation loads has changed: it was not run again, and the verdict follows from the zones.',
      fr: "Aucun fichier chargé par la simulation n'a changé : elle n'a pas été relancée, et le verdict découle des zones.",
    });
  }

  return {
    schema: 'crux-evidence/1',
    project: head.report.app?.name ?? path.basename(projectDir),
    base: { ref: opts.base, commit: mergeBase.slice(0, 12) },
    rulesFrom,
    simulated,
    baseCached,
    verdict: blocked ? 'blocked' : route,
    floor,
    reasons,
    files,
    gates: head.gates,
    behavior,
    diffCoverage: { lines, covered: lines - uncovered.length, uncovered },
    score: { head: head.score, base: base?.score ?? null, lost: uncaught },
    coverage: {
      head: head.coverage,
      base: base?.coverage ?? null,
      uncovered: { head: head.report.ok ? uncoveredStatements(head.report) : [], base: base ? uncoveredStatements(base.report) : [] },
      lost,
    },
    strengthened,
    questions,
    newQuestions,
    warnings: warned,
    policy: { matrix: headMatrix, changes },
    app: head.report.app,
    ...(several ? { apps: compared.map(({ name, behavior: own, matrix }) => ({ name, behavior: own, matrix })) } : {}),
    ...(appsChanged.added.length > 0 || appsChanged.removed.length > 0 ? { appsChanged } : {}),
    ms: Date.now() - started,
  };
}

/** One app: its comparison. Several: the first app whose behavior changed, else no-base if one has none, else identical. */
function summary(compared: { name: string; behavior: Behavior }[], several: boolean): Behavior {
  if (!several) return compared[0]?.behavior ?? { status: 'no-base' };
  const changed = compared.find((app) => app.behavior.status === 'different');
  if (changed) return { status: 'different', firstDifference: { app: changed.name, ...changed.behavior.firstDifference! } };
  if (compared.some((app) => app.behavior.status !== 'identical')) return { status: 'no-base' };
  return { status: 'identical' };
}
