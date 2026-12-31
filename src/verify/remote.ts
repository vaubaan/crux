/**
 * An application written in another language, seen from the engine.
 *
 * The engine stays here; the application answers JSON requests (dispatch a command
 * through its own kernel, evaluate laws, run a fake cloud, list scenarios). `call` is
 * the transport: a pipe to a Python process, or a function exported by a WebAssembly
 * module built from Rust.
 */
import { builtinAdversaries, type DispatchResult, type PolicyMatrix } from '../core/kernel.js';
import type { AppDef, Decision, Json, JsonObject, Level, Principal, World } from '../core/types.js';
import type { Candidate, Change, FakeDef, SimDef, SimEvent } from '../sim/engine.js';
import type { Registry, StatementSite } from './instrument.js';
import type { Subject } from './measure.js';

/** One reply: a result, or the reason the request failed, plus the tripwire counter. */
export interface Reply {
  r?: unknown;
  e?: string;
  kind?: string;
  t?: [number, string];
}

export type Transport = (request: Record<string, unknown>) => Reply;

export interface Description {
  app: {
    name: string;
    tenant: string;
    actions: { name: string; about: string }[];
    personas: Record<string, Principal>;
    open: string[];
    clouds: { name: string; about: string; ops: string[]; fields: Record<string, Level> }[];
    fields: Record<string, Level>;
    laws: { id: string; statement: string; when: 'always' | 'settled' }[];
    /** Parts of the state owned elsewhere, with who owns them. */
    outside?: Record<string, string>;
  };
  init: Json;
  fakes: Record<string, Json>;
  /** Whether the sim declares environment changes. */
  environment?: boolean;
}

export class RemoteError extends Error {
  constructor(message: string) {
    super(message);
    // The engine reports crashes as "<name>: <message>"; the remote message already has that shape.
    this.name = 'remote';
  }
}

/** "ValueError: bad input" becomes an error named ValueError, as a local crash would be. */
function failure(text: string): RemoteError {
  const error = new RemoteError(text);
  const split = /^([A-Za-z_][\w.]*): ([\s\S]*)$/.exec(text);
  if (split) {
    error.name = split[1]!;
    error.message = split[2]!;
  }
  return error;
}

export interface RemoteExtras {
  /** Purity findings known before anything ran (for example from a build step). */
  readonly staticPurity?: { what: string; file: string; line: number }[];
  readonly orphans?: () => StatementSite[];
  readonly registry?: Registry;
  readonly now: () => number;
}

export function remoteSubject(transport: Transport, description: Description, extras: RemoteExtras): Subject {
  let trips = 0;
  let seen = 0;
  let lastTrip = '';
  const call = <T>(request: Record<string, unknown>): T => {
    const reply = transport(request);
    if (reply.t) [trips, lastTrip] = reply.t;
    if (reply.e !== undefined) throw failure(reply.e);
    return reply.r as T;
  };
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const info = description.app;

  const lawCache = new WeakMap<object, Map<string, Map<string, true | string | { e: string }>>>();
  const lawVerdict = (id: string, when: string, world: World<unknown>): true | string => {
    let perWorld = lawCache.get(world);
    if (!perWorld) lawCache.set(world, (perWorld = new Map()));
    let batch = perWorld.get(when);
    if (!batch) {
      batch = new Map(call<[string, true | string | { e: string }][]>({ op: 'laws', when, world }));
      perWorld.set(when, batch);
    }
    const verdict = batch.get(id);
    if (verdict === undefined) throw new RemoteError(`law "${id}" was not evaluated`);
    if (typeof verdict === 'object') throw failure(verdict.e);
    return verdict === true ? true : String(verdict);
  };

  const guardCache = new Map<string, Decision>();
  const guard = (who: Principal, action: string, tenant: string): Decision => {
    const key = JSON.stringify([who, action, tenant]);
    let decision = guardCache.get(key);
    if (!decision) guardCache.set(key, (decision = call<Decision>({ op: 'guard', who, action, tenant })));
    return decision;
  };

  const app: AppDef<unknown> = {
    name: info.name,
    tenant: info.tenant,
    init: () => clone(description.init),
    actions: info.actions.map((action) => ({
      ...action,
      run: () => {
        throw new RemoteError('actions of a remote application run in its own kernel');
      },
    })),
    policy: (who, action, tenant) => guard(who, action, tenant),
    personas: info.personas,
    open: info.open,
    clouds: info.clouds,
    fields: info.fields,
    laws: info.laws.map((law) => ({ ...law, check: (world) => lawVerdict(law.id, law.when, world) })),
    ...(info.outside && Object.keys(info.outside).length > 0 ? { outside: info.outside } : {}),
  };

  const shape = (result: DispatchResult<unknown>): DispatchResult<unknown> => {
    if (!result || typeof result.outcome !== 'string' || !Array.isArray(result.effects) || !Array.isArray(result.logs)) {
      throw new RemoteError('the application kernel returned a malformed result');
    }
    const shaped = { state: result.state, outcome: result.outcome, denied: result.denied === true, effects: result.effects, logs: result.logs };
    return result.output === undefined || result.output === null ? shaped : { ...shaped, output: result.output };
  };

  const fakes: Record<string, FakeDef> = {};
  for (const cloud of info.clouds) {
    fakes[cloud.name] = {
      init: () => clone(description.fakes[cloud.name] ?? null),
      handle: (state, effect) => {
        const out = call<{ cloud: unknown; result?: Json; error?: string; events?: SimEvent[] }>({ op: 'fake', cloud: cloud.name, state, effect });
        if (!out || !('cloud' in out)) throw new RemoteError(`fake "${cloud.name}" must return its new state as "cloud"`);
        return out;
      },
    };
  }

  const sim: SimDef<unknown> = {
    app,
    fakes,
    scenarios: (world) => call<Candidate[]>({ op: 'scenarios', world }),
    settle: (world) => call<Candidate[]>({ op: 'settle', world }),
    ...(description.environment ? { environment: (world: World<unknown>) => call<Change[]>({ op: 'environment', world }) } : {}),
    dispatch: (state, command, clock) => shape(call<DispatchResult<unknown>>({ op: 'dispatch', state, command: command as unknown as JsonObject, clock })),
  };

  const registry: Registry = extras.registry ?? { statements: [], mutants: [] };
  const refresh = (): void => {
    if (extras.registry) return;
    const fresh = call<Registry>({ op: 'registry' });
    registry.statements = fresh.statements;
    registry.mutants = fresh.mutants;
  };
  refresh();
  let baselinePurity: { what: string; file: string; line: number }[] = [];

  return {
    sim,
    registry,
    activate: (id) => {
      call({ op: 'mutant', id });
    },
    hits: () => {
      const flags: number[] = [];
      for (const id of call<number[]>({ op: 'coverage' })) flags[id] = 1;
      return flags;
    },
    beforeSeed: () => undefined,
    probe: () => {
      if (trips === seen) return undefined;
      seen = trips;
      return lastTrip;
    },
    mark: () => {
      // Files imported lazily during the runs are part of the registry too.
      refresh();
      baselinePurity = [...(extras.staticPurity ?? []), ...call<{ what: string; file: string; line: number }[]>({ op: 'violations' })];
    },
    forget: () => {
      seen = trips;
    },
    purity: () => baselinePurity,
    orphans: () => (extras.orphans ? extras.orphans() : call<StatementSite[]>({ op: 'orphans' })),
    matrix: (): PolicyMatrix => {
      const people = { ...info.personas, ...builtinAdversaries(info.tenant) };
      const cells: Record<string, Record<string, string>> = {};
      for (const action of info.actions) {
        const row: Record<string, string> = {};
        for (const [name, who] of Object.entries(people)) {
          const decision = guard(who, action.name, info.tenant);
          row[name] = decision.allow ? 'allow' : decision.reason;
        }
        cells[action.name] = row;
      }
      return { personas: Object.keys(people), actions: info.actions.map((a) => a.name), cells };
    },
    now: extras.now,
  };
}
