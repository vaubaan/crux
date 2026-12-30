import type { LawDefinition } from '../core/types.js';

/**
 * Auto-derived canonical state fingerprint (zero forgotten fields!).
 * Deterministically serializes ANY state tree without manual field listing:
 * - Sorts plain/class object keys alphabetically
 * - Sorts Map entries by canonical key and Set values canonically
 * - Preserves Array order
 * - Handles Date (ISO string), bigint ("123n"), NaN/Infinity/-Infinity, normalizes -0 -> 0
 * - Handles undefined, null, booleans, strings, RegExp, typed arrays
 * - Safely detects circular references ("[Circular]") while preserving shared non-circular DAG subtrees
 */
function serializeCanonical(value: unknown, ancestors: Set<object>): string {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'undefined') return 'undefined';
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'bigint') return JSON.stringify(`${(value as bigint).toString()}n`);
  if (kind === 'number') {
    const n = value as number;
    if (Number.isNaN(n)) return '"NaN"';
    if (n === Number.POSITIVE_INFINITY) return '"Infinity"';
    if (n === Number.NEGATIVE_INFINITY) return '"-Infinity"';
    if (Object.is(n, -0) || n === 0) return '0';
    return String(n);
  }
  if (kind === 'symbol') return JSON.stringify((value as symbol).toString());
  if (kind === 'function') {
    const fn = value as (...args: unknown[]) => unknown;
    return JSON.stringify(`[Function:${fn.name || 'anonymous'}]`);
  }

  const obj = value as object;
  if (obj instanceof Date) {
    return Number.isNaN(obj.getTime()) ? '"Invalid Date"' : JSON.stringify(obj.toISOString());
  }
  if (obj instanceof RegExp) {
    return JSON.stringify(obj.toString());
  }
  if (ancestors.has(obj)) {
    return '"[Circular]"';
  }

  ancestors.add(obj);
  try {
    if (Array.isArray(obj)) {
      return `[${obj.map((item) => serializeCanonical(item, ancestors)).join(',')}]`;
    }
    if (obj instanceof Map) {
      const entries: Array<[string, string]> = [];
      for (const [k, v] of obj.entries()) {
        entries.push([serializeCanonical(k, ancestors), serializeCanonical(v, ancestors)]);
      }
      entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      return `{"$type":"Map","entries":[${entries.map(([k, v]) => `[${k},${v}]`).join(',')}]}`;
    }
    if (obj instanceof Set) {
      const items: string[] = [];
      for (const item of obj.values()) {
        items.push(serializeCanonical(item, ancestors));
      }
      items.sort();
      return `{"$type":"Set","values":[${items.join(',')}]}`;
    }
    if (ArrayBuffer.isView(obj)) {
      const view = new Uint8Array(obj.buffer, obj.byteOffset, obj.byteLength);
      const typeName = obj.constructor?.name ?? 'TypedArray';
      return `{"$type":${JSON.stringify(typeName)},"bytes":[${Array.from(view).join(',')}]}`;
    }

    const record = obj as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts = keys.map((k) => `${JSON.stringify(k)}:${serializeCanonical(record[k], ancestors)}`);
    return `{${parts.join(',')}}`;
  } finally {
    ancestors.delete(obj);
  }
}

export function canonicalFingerprint(value: unknown): string {
  return serializeCanonical(value, new Set<object>());
}

/**
 * Deterministic PRNG (Mulberry32) so every chaos failure is 100% reproducible from a single integer seed.
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimStepLog {
  step: number;
  action: string;
  fault?: string;
  outcome: string;
}

export interface SimulatableSystem<W, A> {
  readonly name: string;
  initWorld: () => W;
  /**
   * Lists candidate actions/events (including partner webhooks & adversarial actions)
   * available at the current state.
   */
  generateActions: (world: W) => A[];
  /** Human-readable compact action label */
  describeAction: (action: A) => string;
  /** Apply one action deterministically, optionally injecting a network fault */
  step: (
    world: W,
    action: A,
    faultMode: 'normal' | 'duplicate_webhook' | 'ambiguous_timeout_succeeded' | 'ambiguous_timeout_failed',
  ) => { outcome: string; faultLabel?: string };
  /** Run reconciler / obligation drainer up to maxTicks until settled or stuck */
  reconcile: (world: W, maxTicks?: number) => number;
  /** True when no pending obligations remain in flight */
  isSettled: (world: W) => boolean;
  /**
   * Optional custom observable state fingerprint for Behavioral Diff.
   * When omitted, automatically falls back to `canonicalFingerprint(world)` (zero forgotten fields!).
   */
  fingerprint?: (world: W) => string;
  /** Observable transition summary for Behavioral Diff */
  observableSummary: (world: W) => string;
  /** Safety, security, GDPR, and liveness laws */
  laws: readonly LawDefinition<W>[];
  /** Known classified scenario prefixes (already answered by humans in laws/) */
  knownScenarioSignatures?: readonly string[];
}

export interface DstFailure {
  seed: number;
  lawName: string;
  lawKind: string;
  reason: string;
  trace: SimStepLog[];
  finalStateSummary: string;
}

export interface DstReport {
  systemName: string;
  seedsRun: number;
  totalStepsExecuted: number;
  faultsInjected: number;
  lawsChecked: number;
  passed: boolean;
  chaosSurvivalRate: number;
  firstFailure?: DstFailure;
}

/**
 * Gate 2 — In-Memory Deterministic Simulation Testing (DST) Engine.
 * Runs the REAL TypeScript syncs + policies against faithful in-memory cloud fakes
 * under duplicate webhooks, out-of-order deliveries, ambiguous timeouts, and hostile actors.
 */
export function runDstVerification<W, A>(
  system: SimulatableSystem<W, A>,
  options: { seeds?: number; maxStepsPerSeed?: number; faultProbability?: number } = {},
): DstReport {
  const seeds = options.seeds ?? 120;
  const maxSteps = options.maxStepsPerSeed ?? 18;
  const faultProb = options.faultProbability ?? 0.35;

  let totalSteps = 0;
  let faultsInjected = 0;
  let survivedSeeds = 0;
  let firstFailure: DstFailure | undefined;

  const securityLaws = system.laws.filter((l) => l.kind === 'security' || l.kind === 'gdpr');
  const settledSafetyLaws = system.laws.filter((l) => l.kind === 'safety' || l.kind === 'gdpr');
  const livenessLaws = system.laws.filter((l) => l.kind === 'liveness');

  for (let seed = 1; seed <= seeds; seed++) {
    const rng = createSeededRng(seed * 2654435761);
    const world = system.initWorld();
    const trace: SimStepLog[] = [];
    let failedInSeed: DstFailure | undefined;

    for (let stepIdx = 1; stepIdx <= maxSteps; stepIdx++) {
      const candidates = system.generateActions(world);
      if (candidates.length === 0) break;

      const action = candidates[Math.floor(rng() * candidates.length)]!;
      let faultMode: 'normal' | 'duplicate_webhook' | 'ambiguous_timeout_succeeded' | 'ambiguous_timeout_failed' =
        'normal';

      if (rng() < faultProb) {
        const r = rng();
        if (r < 0.34) faultMode = 'duplicate_webhook';
        else if (r < 0.67) faultMode = 'ambiguous_timeout_succeeded';
        else faultMode = 'ambiguous_timeout_failed';
      }

      const res = system.step(world, action, faultMode);
      totalSteps++;
      if (res.faultLabel) faultsInjected++;

      trace.push({
        step: stepIdx,
        action: system.describeAction(action),
        fault: res.faultLabel,
        outcome: res.outcome,
      });

      // Security invariants must hold at EVERY single step (never temporarily violated!)
      for (const law of securityLaws) {
        if (law.kind === 'gdpr' && !system.isSettled(world)) continue;
        const verdict = law.check(world);
        if (verdict !== true) {
          failedInSeed = {
            seed,
            lawName: law.name,
            lawKind: law.kind,
            reason: verdict,
            trace: [...trace],
            finalStateSummary: system.observableSummary(world),
          };
          break;
        }
      }
      if (failedInSeed) break;

      // Periodically reconcile to settled state and assert safety + liveness
      if (stepIdx % 5 === 0 || stepIdx === maxSteps) {
        const ticks = system.reconcile(world, 12);
        if (ticks > 0) {
          trace.push({
            step: stepIdx,
            action: 'system.reconcile()',
            outcome: `ran ${ticks} tick(s), settled=${system.isSettled(world)}`,
          });
        }

        for (const law of livenessLaws) {
          const verdict = law.check(world);
          if (verdict !== true) {
            failedInSeed = {
              seed,
              lawName: law.name,
              lawKind: law.kind,
              reason: verdict,
              trace: [...trace],
              finalStateSummary: system.observableSummary(world),
            };
            break;
          }
        }
        if (failedInSeed) break;

        if (system.isSettled(world)) {
          for (const law of settledSafetyLaws) {
            const verdict = law.check(world);
            if (verdict !== true) {
              failedInSeed = {
                seed,
                lawName: law.name,
                lawKind: law.kind,
                reason: verdict,
                trace: [...trace],
                finalStateSummary: system.observableSummary(world),
              };
              break;
            }
          }
        }
        if (failedInSeed) break;
      }
    }

    if (!failedInSeed) {
      survivedSeeds++;
    } else if (!firstFailure) {
      firstFailure = failedInSeed;
    }
  }

  return {
    systemName: system.name,
    seedsRun: seeds,
    totalStepsExecuted: totalSteps,
    faultsInjected,
    lawsChecked: system.laws.length,
    passed: survivedSeeds === seeds,
    chaosSurvivalRate: Number(((survivedSeeds / seeds) * 100).toFixed(2)),
    firstFailure,
  };
}

export interface TransitionEdge {
  fromFingerprint: string;
  action: string;
  outcome: string;
  toFingerprint: string;
}

export interface BehavioralDiffReport {
  baseName: string;
  candidateName: string;
  baseEdgesCount: number;
  candidateEdgesCount: number;
  addedTransitions: TransitionEdge[];
  removedTransitions: TransitionEdge[];
  isEmpty: boolean;
  autoMergeRefactorAllowed: boolean;
}

function resolveWorldFingerprint<W, A>(system: SimulatableSystem<W, A>, world: W): string {
  return system.fingerprint ? system.fingerprint(world) : canonicalFingerprint(world);
}

function exploreCanonicalGraph<W, A>(
  system: SimulatableSystem<W, A>,
  maxDepth: number,
  maxStates: number,
): Map<string, TransitionEdge> {
  const edges = new Map<string, TransitionEdge>();
  const visited = new Set<string>();
  const start = system.initWorld();
  const queue: Array<{ actionsSoFar: A[]; depth: number }> = [{ actionsSoFar: [], depth: 0 }];
  visited.add(resolveWorldFingerprint(system, start));

  // Replay helper so every branch gets an isolated fresh world without requiring custom clone()
  const replay = (actions: A[]): W => {
    const w = system.initWorld();
    for (const a of actions) {
      system.step(w, a, 'normal');
      system.reconcile(w, 6);
    }
    return w;
  };

  while (queue.length > 0 && visited.size < maxStates) {
    const current = queue.shift()!;
    if (current.depth >= maxDepth) continue;

    const baseWorld = replay(current.actionsSoFar);
    const fromFp = resolveWorldFingerprint(system, baseWorld);
    const candidates = system.generateActions(baseWorld);

    for (const action of candidates) {
      const nextWorld = replay(current.actionsSoFar);
      const actionLabel = system.describeAction(action);
      const stepRes = system.step(nextWorld, action, 'normal');
      system.reconcile(nextWorld, 6);
      const toFp = resolveWorldFingerprint(system, nextWorld);

      const edgeKey = `${fromFp} --[${actionLabel} => ${stepRes.outcome}]--> ${toFp}`;
      if (!edges.has(edgeKey)) {
        edges.set(edgeKey, {
          fromFingerprint: fromFp,
          action: actionLabel,
          outcome: stepRes.outcome,
          toFingerprint: toFp,
        });
      }

      if (!visited.has(toFp) && visited.size < maxStates) {
        visited.add(toFp);
        queue.push({ actionsSoFar: [...current.actionsSoFar, action], depth: current.depth + 1 });
      }
    }
  }

  return edges;
}

/**
 * Gate 3a — Behavioral Diff Engine.
 * Compares the reachable observable state-transition graph of `main` vs `PR` modulo internal code structure.
 * Proves `Behavioral Diff == ∅` for pure [REFACTOR] PRs.
 */
export function computeBehavioralDiff<W, A>(
  baseSystem: SimulatableSystem<W, A>,
  candidateSystem: SimulatableSystem<W, A>,
  options: { maxDepth?: number; maxStates?: number } = {},
): BehavioralDiffReport {
  const maxDepth = options.maxDepth ?? 3;
  const maxStates = options.maxStates ?? 80;

  const baseEdges = exploreCanonicalGraph(baseSystem, maxDepth, maxStates);
  const candEdges = exploreCanonicalGraph(candidateSystem, maxDepth, maxStates);

  const addedTransitions: TransitionEdge[] = [];
  const removedTransitions: TransitionEdge[] = [];

  for (const [key, edge] of candEdges) {
    if (!baseEdges.has(key)) addedTransitions.push(edge);
  }
  for (const [key, edge] of baseEdges) {
    if (!candEdges.has(key)) removedTransitions.push(edge);
  }

  const isEmpty = addedTransitions.length === 0 && removedTransitions.length === 0;

  return {
    baseName: baseSystem.name,
    candidateName: candidateSystem.name,
    baseEdgesCount: baseEdges.size,
    candidateEdgesCount: candEdges.size,
    addedTransitions,
    removedTransitions,
    isEmpty,
    autoMergeRefactorAllowed: isEmpty,
  };
}

export interface ElicitedScenario {
  id: string;
  signature: string;
  sequence: string[];
  resultingState: string;
  resultingFingerprint: string;
  question: string;
}

export interface ElicitStepContext<W, A> {
  readonly step: number;
  readonly action: A;
  readonly label: string;
  readonly outcome: string;
  readonly faultLabel?: string;
  readonly world: W;
}

const DOMAIN_AGNOSTIC_INTEREST_SIGNALS = [
  'denied',
  'deny',
  'forbid',
  'rejected',
  'reject',
  'conflict',
  'pending',
  'reconcil',
  'compensat',
  'rollback',
  'fallback',
  'disconnect',
  'unplug',
  'detach',
  'kill',
  'terminate',
  'disable',
  'revoke',
  'suspend',
  'cancel',
  'delete',
  'erase',
  'purge',
  'drop',
  'outage',
  'timeout',
  'stale',
  'drift',
  'error',
  'fail',
  'webhook',
  'agent',
  'attack',
] as const;

export function isInterestingStepDefault(
  label: string,
  outcome: string,
  faultLabel?: string,
): boolean {
  if (faultLabel) return true;
  const hay = `${label} ${outcome}`.toLowerCase();
  return DOMAIN_AGNOSTIC_INTEREST_SIGNALS.some((token) => hay.includes(token));
}

/**
 * Gate 3b — MIT Foundry-inspired Active Scenario Elicitation (domain-agnostic).
 * Surfaces interesting interleavings not yet explicitly classified in laws/ across any domain
 * (SaaS, Audio/Hardware, Finance, Workflows) when a fault is injected, an edge/boundary outcome
 * or action occurs, or a caller-supplied predicate matches.
 */
export function elicitAmbiguousScenarios<W, A>(
  system: SimulatableSystem<W, A>,
  options: {
    maxScenarios?: number;
    seeds?: number;
    isInteresting?: (ctx: ElicitStepContext<W, A>) => boolean;
  } = {},
): ElicitedScenario[] {
  const maxScenarios = options.maxScenarios ?? 4;
  const seeds = options.seeds ?? 60;
  const known = new Set(system.knownScenarioSignatures ?? []);
  const found = new Map<string, ElicitedScenario>();

  for (let seed = 1; seed <= seeds && found.size < maxScenarios; seed++) {
    const rng = createSeededRng(seed * 1013904223);
    const world = system.initWorld();
    const seq: string[] = [];
    let hadInterestingStep = false;
    let recorded = false;

    for (let stepIdx = 1; stepIdx <= 5; stepIdx++) {
      const candidates = system.generateActions(world);
      if (candidates.length === 0) break;
      const action = candidates[Math.floor(rng() * candidates.length)]!;
      const faultMode =
        rng() < 0.35
          ? rng() < 0.5
            ? 'duplicate_webhook'
            : 'ambiguous_timeout_succeeded'
          : 'normal';
      const label = system.describeAction(action);
      const res = system.step(world, action, faultMode);
      const stepInteresting =
        isInterestingStepDefault(label, res.outcome, res.faultLabel) ||
        Boolean(
          options.isInteresting?.({
            step: stepIdx,
            action,
            label,
            outcome: res.outcome,
            faultLabel: res.faultLabel,
            world,
          }),
        );
      if (stepInteresting) {
        hadInterestingStep = true;
      }
      seq.push(res.faultLabel ? `${label} [${res.faultLabel}]` : label);
      system.reconcile(world, 6);

      if (stepIdx >= 3 && hadInterestingStep) {
        const sig = seq.join(' -> ');
        if (!known.has(sig) && !found.has(sig)) {
          const fp = resolveWorldFingerprint(system, world);
          const summary = system.observableSummary(world) || fp;
          found.set(sig, {
            id: `SCEN-${found.size + 1}`,
            signature: sig,
            sequence: [...seq],
            resultingState: summary,
            resultingFingerprint: fp,
            question: `Est-ce que la séquence "${sig}" aboutissant à (${summary}) est AUTORISÉE ou INTERDITE ?`,
          });
          recorded = true;
          break;
        }
      }
    }

    if (!recorded && seq.length >= 2 && hadInterestingStep && found.size < maxScenarios) {
      const sig = seq.join(' -> ');
      if (!known.has(sig) && !found.has(sig)) {
        const fp = resolveWorldFingerprint(system, world);
        const summary = system.observableSummary(world) || fp;
        found.set(sig, {
          id: `SCEN-${found.size + 1}`,
          signature: sig,
          sequence: [...seq],
          resultingState: summary,
          resultingFingerprint: fp,
          question: `Est-ce que la séquence "${sig}" aboutissant à (${summary}) est AUTORISÉE ou INTERDITE ?`,
        });
      }
    }
  }

  return [...found.values()];
}
