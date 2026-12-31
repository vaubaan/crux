/**
 * Deterministic simulation: the real actions and policy, fake clouds, and a seeded
 * scheduler that loses requests, loses replies, duplicates and reorders deliveries.
 *
 * Faults are injected by the engine, never by application code, and "settled" is
 * defined by the engine (nothing in flight and a state fixpoint), never by the harness.
 */
import { createHash } from 'node:crypto';
import { canonical, changedOutside, dispatch, fieldLevels, sensitiveValues, type DispatchResult } from '../core/kernel.js';
import {
  brand,
  CruxError,
  type AppDef,
  type Command,
  type Effect,
  type Json,
  type JsonObject,
  type LastStep,
  type Principal,
  type World,
} from '../core/types.js';

/** An incoming event produced by a fake cloud (for example a webhook). */
export interface SimEvent {
  readonly action: string;
  readonly input: JsonObject;
  readonly as: Principal;
  readonly tenant?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface FakeDef<C = any> {
  readonly init: () => C;
  /**
   * Pure reducer: applies one effect to the fake cloud. Return `error` to answer as a provider
   * that failed: the reply action receives status "error" with this text as its result.
   */
  readonly handle: (cloud: C, effect: Effect) => { cloud: C; result?: Json; error?: string; events?: readonly SimEvent[] };
}

export interface Candidate {
  readonly label?: string;
  readonly action: string;
  readonly input?: JsonObject;
  readonly as: Principal;
  readonly tenant?: string;
}

/**
 * A change of the outside world: one outside part of the app (`AppDef.outside`) takes a new
 * value. Data, computed by the sim; the engine never makes up a value.
 */
export interface Change {
  readonly label: string;
  readonly part: string;
  readonly value: Json;
}

export interface SimDef<S> {
  readonly app: AppDef<S>;
  readonly fakes: Readonly<Record<string, FakeDef>>;
  /** What could happen next, given the current world. */
  readonly scenarios: (world: World<S>) => readonly Candidate[];
  /** Background jobs to run while settling (reconcilers, sweepers). */
  readonly settle?: (world: World<S>) => readonly Candidate[];
  /**
   * How the parts owned elsewhere may change next. The engine draws these candidates with the
   * scenarios, in the same pool, and skips those that would change nothing. They are random
   * steps only: they never run while the system settles.
   */
  readonly environment?: (world: World<S>) => readonly Change[];
  /**
   * Replaces the built-in kernel. Used when the application is written in another
   * language: its own kernel, the one that runs in production, handles the command.
   */
  readonly dispatch?: (state: S, command: Command, clock: { now: number; seq: number }) => DispatchResult<S>;
}

export function defineFake<C>(def: FakeDef<C>): FakeDef<C> {
  return Object.freeze({ ...def });
}

export function defineSim<S>(def: SimDef<S>): SimDef<S> {
  for (const cloud of def.app.clouds) {
    if (!def.fakes[cloud.name]) throw new CruxError('bad_sim', `Cloud "${cloud.name}" has no fake.`);
  }
  if (def.environment && Object.keys(def.app.outside ?? {}).length === 0) {
    throw new CruxError('bad_sim', 'The sim has an environment, but the app declares no outside part.');
  }
  return brand({ ...def }, 'sim');
}

export function seededRng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimOptions {
  readonly seeds: number;
  readonly steps: number;
  readonly faultRate: number;
  /** Called after every dispatch; returns a description when ambient authority was used. */
  readonly probe?: () => string | undefined;
  /** Called before every seed (loop budgets, counters). */
  readonly beforeSeed?: () => void;
  /** Stop at the first failing seed (used for mutants). */
  readonly stopOnFailure?: boolean;
  /** Run this single seed instead of 1..seeds. */
  readonly only?: number;
  /** Observes the world after each step (used to explain where two runs diverge). */
  readonly onStep?: (seed: number, index: number, snapshot: () => string) => void;
}

export interface Failure {
  readonly seed: number;
  readonly step: number;
  readonly law: string;
  readonly reason: string;
  readonly trace: readonly string[];
}

export interface SeedTrace {
  /** Chained digest after each step: equal prefixes mean equal observable behavior. */
  readonly digests: string[];
  /** Human-readable step descriptions, aligned with `digests`. */
  readonly steps: string[];
}

export interface SimResult {
  readonly seeds: number;
  stepsRun: number;
  readonly faults: Record<string, number>;
  readonly lawEvals: Record<string, number>;
  readonly actions: Record<string, { applied: number; denied: number }>;
  /** Environment changes applied, per outside part. */
  readonly environment: Record<string, number>;
  readonly failures: Failure[];
  readonly traces: Record<number, SeedTrace>;
}

export const BUILTIN_LAWS = {
  crash: 'crux/no-crash',
  leak: 'crux/no-leak',
  settles: 'crux/settles',
  pure: 'crux/pure',
  outside: 'crux/outside-untouched',
} as const;

interface Message {
  readonly action: string;
  readonly input: JsonObject;
  readonly who: Principal;
  readonly tenant?: string;
  readonly label: string;
}

const REPLY_PRINCIPAL: Principal = { kind: 'system', id: 'crux:reply' };
const ENVIRONMENT_PRINCIPAL: Principal = { kind: 'system', id: 'crux:environment' };
const SETTLE_ROUNDS = 8;
const SETTLE_DELIVERIES = 500;

class LawBroken extends Error {
  constructor(
    readonly law: string,
    readonly reason: string,
  ) {
    super(reason);
  }
}

function findLeak(value: Json, tainted: ReadonlySet<string>): string | undefined {
  if (typeof value === 'string') {
    for (const secret of tainted) if (value.includes(secret)) return secret;
    return undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findLeak(item, tainted);
      if (hit) return hit;
    }
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      const hit = findLeak(child, tainted);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** Runs one seed to completion and returns its trace, or throws nothing: failures are data. */
function runSeed<S>(sim: SimDef<S>, seed: number, opts: SimOptions, out: SimResult): Failure | undefined {
  const { app } = sim;
  const rng = seededRng(seed);
  const levels = fieldLevels(app as AppDef<unknown>);
  const tainted = new Set<string>();
  const inflight: Message[] = [];
  const digests: string[] = [];
  const steps: string[] = [];
  let state = app.init();
  const clouds: Record<string, unknown> = {};
  for (const cloud of app.clouds) clouds[cloud.name] = sim.fakes[cloud.name]!.init();
  const logs: JsonObject[] = [];
  let now = 0;
  let seq = 0;
  let last: LastStep | undefined;
  let prev: S | undefined;
  const history: LastStep[] = [];
  let chain = '';
  let stepNo = 0;

  const world = (): World<S> => ({ state, clouds, logs, now, last, ...(prev === undefined ? {} : { prev }), history });
  const bump = (name: string): void => {
    out.faults[name] = (out.faults[name] ?? 0) + 1;
  };
  const record = (label: string, detail: string, payload: string): void => {
    chain = createHash('sha1').update(chain).update(label).update(detail).update(payload).digest('hex').slice(0, 16);
    digests.push(chain);
    steps.push(`${label} -> ${detail}`);
  };

  const checkLaws = (when: 'always' | 'settled'): void => {
    const view = world();
    for (const law of app.laws) {
      if (law.when !== 'always' && law.when !== when) continue;
      out.lawEvals[law.id] = (out.lawEvals[law.id] ?? 0) + 1;
      const verdict = law.check(view);
      if (verdict !== true) throw new LawBroken(law.id, String(verdict));
    }
  };

  const runEffect = (effect: Effect, faulty: boolean): void => {
    const fake = sim.fakes[effect.cloud]!;
    const cloud = app.clouds.find((candidate) => candidate.name === effect.cloud)!;
    for (const [field, value] of Object.entries(effect.input)) {
      const level = cloud.fields[field];
      if (level === 'pii' || level === 'secret') continue;
      const leak = findLeak(value, tainted);
      if (leak) {
        throw new LawBroken(BUILTIN_LAWS.leak, `Sensitive value sent to ${cloud.name}.${effect.op} in non-sensitive field "${field}".`);
      }
    }
    let fault = 'none';
    if (faulty && rng() < opts.faultRate) {
      const r = rng();
      fault = r < 1 / 4 ? 'request_lost' : r < 2 / 4 ? 'reply_lost' : r < 3 / 4 ? 'reply_duplicated' : 'provider_error';
      bump(fault);
    }
    let result: Json = null;
    // A provider error: the provider refused the request, as an adapter that throws in production.
    let failed: string | undefined = fault === 'provider_error' ? 'simulated provider error' : undefined;
    if (fault !== 'request_lost' && fault !== 'provider_error') {
      const handled = fake.handle(clouds[effect.cloud], effect);
      clouds[effect.cloud] = handled.cloud;
      result = handled.result ?? null;
      // null comes from Python (None) or Rust (no error): it means none.
      if (handled.error !== undefined && handled.error !== null) failed = String(handled.error);
      for (const event of handled.events ?? []) {
        const message: Message = {
          action: event.action,
          input: event.input,
          who: event.as,
          tenant: event.tenant,
          label: `event ${event.action}`,
        };
        inflight.push(message);
        if (faulty && rng() < opts.faultRate / 2) {
          bump('event_duplicated');
          inflight.push(message);
        }
      }
    }
    if (effect.reply === undefined) return;
    const timedOut = fault === 'request_lost' || fault === 'reply_lost';
    const reply: Message = {
      action: effect.reply,
      input: { key: effect.key, status: timedOut ? 'timeout' : failed !== undefined ? 'error' : 'ok', result: timedOut ? null : failed ?? result },
      who: REPLY_PRINCIPAL,
      label: `reply ${effect.cloud}.${effect.op}${timedOut ? ' (timeout)' : failed !== undefined ? ' (error)' : ''}`,
    };
    inflight.push(reply);
    if (fault === 'reply_duplicated') inflight.push(reply);
  };

  const perform = (message: Message, faulty: boolean): void => {
    stepNo++;
    out.stepsRun++;
    now++;
    seq++;
    const input = message.input;
    sensitiveValues(input, levels, tainted);
    const before = canonical(state);
    const command: Command = { action: message.action, input, who: message.who, tenant: message.tenant };
    const result = sim.dispatch ? sim.dispatch(state, command, { now, seq }) : dispatch(app, state, command, { now, seq });
    prev = state;
    state = result.state;
    const after = canonical(state);
    const tally = (out.actions[message.action] ??= { applied: 0, denied: 0 });
    if (result.denied) tally.denied++;
    else tally.applied++;
    last = {
      action: message.action,
      input,
      who: message.who,
      tenant: message.tenant ?? app.tenant,
      outcome: result.outcome,
      denied: result.denied,
      changed: before !== after,
      ...(result.output === undefined ? {} : { output: result.output }),
    };
    history.push(last);
    for (const log of result.logs) {
      const leak = findLeak(log, tainted);
      if (leak) throw new LawBroken(BUILTIN_LAWS.leak, `Sensitive value reached the logs of "${message.action}".`);
      logs.push(log);
    }
    for (const effect of result.effects) runEffect(effect, faulty);
    record(
      `${message.who.kind}:${message.who.id} ${message.label}`,
      result.outcome,
      `${after}|${canonical(clouds)}|${canonical(result.effects as unknown as Json)}|${canonical(result.logs as unknown as Json)}${result.output === undefined ? '' : `|${canonical(result.output)}`}`,
    );
    opts.onStep?.(
      seed,
      digests.length - 1,
      () => `{"state":${after},"clouds":${canonical(clouds)},"effects":${canonical(result.effects as unknown as Json)},"logs":${canonical(result.logs as unknown as Json)}${result.output === undefined ? '' : `,"output":${canonical(result.output)}`}}`,
    );
    const ambient = opts.probe?.();
    if (ambient) throw new LawBroken(BUILTIN_LAWS.pure, ambient);
    const touched = changedOutside(app, prev as S, state);
    if (touched !== undefined) {
      throw new LawBroken(BUILTIN_LAWS.outside, `${message.action} changed "${touched}", a part owned elsewhere (${app.outside![touched]}).`);
    }
    checkLaws('always');
  };

  /** The outside world moves: one outside part takes the value the sim computed. */
  const change = (env: Change): void => {
    stepNo++;
    out.stepsRun++;
    now++;
    const before = state as Record<string, unknown>;
    prev = state;
    state = { ...before, [env.part]: JSON.parse(JSON.stringify(env.value)) as Json } as S;
    const after = canonical(state);
    out.environment[env.part] = (out.environment[env.part] ?? 0) + 1;
    last = { action: `env:${env.label}`, input: { part: env.part }, who: ENVIRONMENT_PRINCIPAL, tenant: app.tenant, outcome: 'changed', denied: false, changed: true };
    history.push(last);
    record(`env ${env.part}: ${env.label}`, 'changed', `${after}|${canonical(clouds)}`);
    opts.onStep?.(seed, digests.length - 1, () => `{"state":${after},"clouds":${canonical(clouds)},"effects":[],"logs":[]}`);
    checkLaws('always');
  };

  /** The environment candidates that would change something. A change may only name an outside part. */
  const environment = (view: World<S>): Change[] => {
    if (!sim.environment) return [];
    const current = state as Record<string, unknown>;
    return sim.environment(view).filter((env) => {
      if (!env || typeof env.part !== 'string' || !(env.part in (app.outside ?? {}))) {
        throw new CruxError('bad_sim', `Environment change "${env?.label}" names "${env?.part}", which is not an outside part of the app.`);
      }
      return canonical(env.value, `$.environment.${env.part}`) !== canonical(current[env.part] ?? null);
    });
  };

  const settle = (): void => {
    let previous = '';
    for (let round = 0; round < SETTLE_ROUNDS; round++) {
      let deliveries = 0;
      while (inflight.length > 0) {
        if (++deliveries > SETTLE_DELIVERIES) {
          throw new LawBroken(BUILTIN_LAWS.settles, 'Messages keep producing messages: the system never becomes quiet.');
        }
        perform(inflight.shift()!, false);
      }
      for (const job of sim.settle?.(world()) ?? []) {
        perform({ action: job.action, input: job.input ?? {}, who: job.as, tenant: job.tenant, label: job.label ?? job.action }, false);
      }
      const fingerprint = `${canonical(state)}|${canonical(clouds)}`;
      if (inflight.length === 0 && fingerprint === previous) {
        checkLaws('settled');
        return;
      }
      previous = fingerprint;
    }
    throw new LawBroken(BUILTIN_LAWS.settles, `No stable state after ${SETTLE_ROUNDS} settle rounds.`);
  };

  try {
    opts.beforeSeed?.();
    for (let i = 1; i <= opts.steps; i++) {
      const view = world();
      const scenarios = sim.scenarios(view);
      // Without an environment, the pool and the draws are exactly those of a sim without one.
      const changes = environment(view);
      const pool = scenarios.length + changes.length;
      if (inflight.length > 0 && (pool === 0 || rng() < 0.5)) {
        const index = Math.floor(rng() * inflight.length);
        perform(inflight.splice(index, 1)[0]!, true);
      } else if (pool > 0) {
        const index = Math.floor(rng() * pool);
        const pick = scenarios[index];
        if (pick) perform({ action: pick.action, input: pick.input ?? {}, who: pick.as, tenant: pick.tenant, label: pick.label ?? pick.action }, true);
        else change(changes[index - scenarios.length]!);
      } else {
        break;
      }
      if (i % 6 === 0) settle();
    }
    settle();
  } catch (error) {
    const broken = error instanceof LawBroken;
    const failure: Failure = {
      seed,
      step: stepNo,
      law: broken ? error.law : BUILTIN_LAWS.crash,
      reason: broken ? error.reason : error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      trace: steps.slice(-12),
    };
    out.traces[seed] = { digests, steps };
    return failure;
  }
  out.traces[seed] = { digests, steps };
  return undefined;
}

export function runSim<S>(sim: SimDef<S>, opts: SimOptions): SimResult {
  const out: SimResult = {
    seeds: opts.seeds,
    stepsRun: 0,
    faults: {},
    lawEvals: {},
    actions: {},
    environment: {},
    failures: [],
    traces: {},
  };
  for (const action of sim.app.actions) out.actions[action.name] = { applied: 0, denied: 0 };
  for (const law of sim.app.laws) out.lawEvals[law.id] = 0;
  const first = opts.only ?? 1;
  const lastSeed = opts.only ?? opts.seeds;
  for (let seed = first; seed <= lastSeed; seed++) {
    const failure = runSeed(sim, seed, opts, out);
    if (failure) {
      out.failures.push(failure);
      if (opts.stopOnFailure) break;
    }
  }
  return out;
}
