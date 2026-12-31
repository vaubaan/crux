/**
 * Store conformance: does a production store give back exactly what the kernel decided?
 *
 * A store that keeps the state in its own tables is edge code: the simulation never
 * runs it. This check takes the states a simulation really goes through, writes each
 * one to the store, reads it back, and compares. Run it in your own tests, against the
 * real database.
 */
import { canonical } from '../core/kernel.js';
import type { Saved, Store } from '../core/runtime.js';
import type { Effect, Json } from '../core/types.js';
import { runSim, type SimDef, type SimOptions } from './engine.js';

export interface StoreIssue {
  readonly seed: number;
  /** 0 is the check that a new store is empty; n is the n-th state of the run. */
  readonly step: number;
  /** Where the value read differs from the value written, e.g. `state.tickets.t1.price`. */
  readonly where: string;
  readonly wrote: string;
  readonly read: string;
}

export interface StoreCheck {
  /** Number of states written and read back. */
  readonly states: number;
  readonly issues: StoreIssue[];
}

const short = (value: unknown): string => {
  const text = value === undefined ? 'absent' : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};

/** The first place where two JSON values differ. */
function firstDifference(wrote: unknown, read: unknown, where: string): { where: string; wrote: string; read: string } | undefined {
  if (canonical(wrote ?? null) === canonical(read ?? null) && (wrote === undefined) === (read === undefined)) return undefined;
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (isObject(wrote) && isObject(read)) {
    for (const key of [...new Set([...Object.keys(wrote), ...Object.keys(read)])].sort()) {
      const found = firstDifference(wrote[key], read[key], `${where}.${key}`);
      if (found) return found;
    }
  }
  if (Array.isArray(wrote) && Array.isArray(read)) {
    for (let i = 0; i < Math.max(wrote.length, read.length); i++) {
      const found = firstDifference(wrote[i], read[i], `${where}[${i}]`);
      if (found) return found;
    }
  }
  return { where, wrote: short(wrote), read: short(read) };
}

/**
 * Writes every state of a few simulated runs to a store and reads it back.
 * `makeStore` must give a new, empty store for each run (a new key is enough).
 * A store that throws (a rejected constraint, for instance) is reported as an issue.
 */
export async function checkStore<S>(
  sim: SimDef<S>,
  makeStore: (seed: number) => Store<S> | Promise<Store<S>>,
  opts: Partial<SimOptions> = {},
): Promise<StoreCheck> {
  const runs = new Map<number, Saved<S>[]>();
  runSim(sim, {
    seeds: opts.seeds ?? 10,
    steps: opts.steps ?? 24,
    faultRate: opts.faultRate ?? 0.3,
    onStep: (seed, index, snapshot) => {
      const { state, effects } = JSON.parse(snapshot()) as { state: S; effects: Effect[] };
      const outbox = effects.filter((effect, at) => effects.findIndex((other) => other.key === effect.key) === at);
      const run = runs.get(seed) ?? [];
      run.push({ state, outbox, seq: index + 1 });
      runs.set(seed, run);
    },
  });

  const issues: StoreIssue[] = [];
  let states = 0;
  for (const [seed, run] of runs) {
    const store = await makeStore(seed);
    let step = 0;
    try {
      const initial = await store.transact((saved) => ({ value: saved }));
      if (initial !== undefined) issues.push({ seed, step, where: 'saved', wrote: 'absent', read: short(initial) });
      for (const wrote of run) {
        step++;
        states++;
        await store.transact(() => ({ save: wrote, value: null }));
        const read = await store.transact((saved) => ({ value: saved }));
        const found = firstDifference(wrote as unknown as Json, read as unknown as Json, 'saved');
        if (found) {
          issues.push({ seed, step, ...found, where: found.where.replace(/^saved\./, '') });
          break;
        }
      }
    } catch (error) {
      issues.push({ seed, step, where: 'transact', wrote: 'a state', read: `error: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return { states, issues };
}
