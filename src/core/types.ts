/** Public data model of Crux. Everything that crosses a boundary is plain JSON. */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** How sensitive a field is. Unknown fields are treated as unclassified and masked. */
export type Level = 'public' | 'internal' | 'pii' | 'secret';

/** Who is asking. Generic on purpose: no domain-specific scopes live in the kernel. */
export interface Principal {
  readonly kind: 'user' | 'agent' | 'webhook' | 'system' | 'anonymous';
  readonly id: string;
  /** Tenant the principal belongs to (users and agents). */
  readonly tenant?: string;
  readonly roles?: readonly string[];
  readonly scopes?: readonly string[];
  /** Webhooks: was the signature verified at the edge? */
  readonly verified?: boolean;
  /** Agents: did a human approve this delegation? */
  readonly approved?: boolean;
  /** Agents: id of the person the agent acts for. Policies and laws may rely on it. */
  readonly onBehalfOf?: string;
}

export interface Decision {
  readonly allow: boolean;
  readonly reason: string;
}

export type Policy = (who: Principal, action: string, tenant: string) => Decision;

/** A request to the outside world, described as data. The kernel never performs I/O. */
export interface Effect {
  readonly cloud: string;
  readonly op: string;
  readonly input: JsonObject;
  /** Idempotency key: the same key must never produce two side effects. */
  readonly key: string;
  /** Action that receives the result as `{ key, status, result }`. Omit for fire-and-forget. */
  readonly reply?: string;
}

/** What a reply action receives when the effect has completed, failed, or timed out. */
export interface EffectReply {
  readonly key: string;
  readonly status: 'ok' | 'error' | 'timeout';
  readonly result: Json;
}

export interface Ctx {
  readonly who: Principal;
  readonly tenant: string;
  /** Logical clock, supplied by the runtime. Never read the wall clock in an action. */
  readonly now: number;
  /** Monotonic dispatch counter, usable to build deterministic identifiers. */
  readonly seq: number;
}

/**
 * What an action may hand back to its caller: any plain data, of any type, interfaces
 * included. The kernel checks the value when the action returns (error `not_json`), as the
 * Python and Rust kernels do: a Date, a Map or a function never reaches the caller.
 */
export type Output = string | number | boolean | null | object;

export interface Step<S> {
  readonly state: S;
  /** Short machine-readable result, e.g. "reserved" or "sold_out". */
  readonly outcome: string;
  readonly effects?: readonly Effect[];
  readonly log?: readonly JsonObject[];
  /** Data handed back to the caller: an identifier just created, the rows of a read. */
  readonly output?: Output | undefined;
}

export interface ActionDef<S> {
  readonly name: string;
  readonly about: string;
  // Inputs are validated by the action itself; the kernel only guarantees JSON.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly run: (state: S, input: any, ctx: Ctx) => Step<S>;
}

export interface CloudDef {
  readonly name: string;
  readonly about: string;
  readonly ops: readonly string[];
  /** Every field that may be sent to this cloud, with its sensitivity. */
  readonly fields: Readonly<Record<string, Level>>;
}

/** What the last dispatch did. Lets laws talk about *who* changed the state. */
export interface LastStep {
  readonly action: string;
  readonly input: JsonObject;
  readonly who: Principal;
  readonly tenant: string;
  readonly outcome: string;
  readonly denied: boolean;
  readonly changed: boolean;
  /** What the action handed back to its caller, if anything. */
  readonly output?: Json;
}

/** Everything a law may look at. */
export interface World<S> {
  readonly state: S;
  /** State of each simulated cloud, keyed by cloud name. */
  readonly clouds: Readonly<Record<string, unknown>>;
  /** Log records already masked by the kernel. */
  readonly logs: readonly JsonObject[];
  readonly now: number;
  readonly last?: LastStep;
  /** The state before `last`: compare it with `state` for laws on what may never change. Absent before the first step. */
  readonly prev?: S;
  /** Every command dispatched so far in this run, oldest first, `last` included: replies, events and denied commands too. */
  readonly history: readonly LastStep[];
}

export interface LawDef<S> {
  readonly id: string;
  /** One plain sentence a non-developer can approve. */
  readonly statement: string;
  /** `always`: after every step. `settled`: once nothing is in flight any more. */
  readonly when: 'always' | 'settled';
  readonly check: (world: World<S>) => true | string;
}

export interface AppDef<S> {
  readonly name: string;
  /** Default tenant used by simulations and the policy matrix. */
  readonly tenant: string;
  readonly init: () => S;
  readonly actions: readonly ActionDef<S>[];
  readonly policy: Policy;
  /** Named principals used by the policy matrix and by scenarios. */
  readonly personas: Readonly<Record<string, Principal>>;
  /** Actions reachable without a tenant match (public endpoints). Empty by default. */
  readonly open?: readonly string[];
  readonly clouds: readonly CloudDef[];
  /** Sensitivity of fields that appear in action inputs and logs. */
  readonly fields?: Readonly<Record<string, Level>>;
  readonly laws: readonly LawDef<S>[];
  /**
   * Top-level keys of the state that another flow owns, each with one sentence saying who.
   * No action may change them: the simulation checks it (`crux/outside-untouched`) and the
   * runtime refuses such a step (`outside_part_changed`). Only the simulation's `environment`
   * changes them. A part leaves this map the day the app owns a copy of it.
   */
  readonly outside?: Readonly<Record<string, string>>;
}

export interface Command {
  readonly action: string;
  readonly input?: JsonObject;
  readonly who: Principal;
  readonly tenant?: string;
}

export class CruxError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CruxError';
  }
}

const BRAND = Symbol.for('crux.brand');

export function brand<T extends object>(value: T, kind: string): T {
  Object.defineProperty(value, BRAND, { value: kind, enumerable: false });
  return Object.freeze(value);
}

export function brandOf(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  return (value as Record<symbol, string>)[BRAND];
}

export function defineAction<S>(def: ActionDef<S>): ActionDef<S> {
  return Object.freeze({ ...def });
}

export function defineCloud(def: CloudDef): CloudDef {
  return Object.freeze({ ...def, ops: Object.freeze([...def.ops]), fields: Object.freeze({ ...def.fields }) });
}

export function defineLaw<S>(def: LawDef<S>): LawDef<S> {
  return Object.freeze({ ...def });
}

export function defineApp<S>(def: AppDef<S>): AppDef<S> {
  const names = new Set<string>();
  for (const action of def.actions) {
    if (names.has(action.name)) throw new CruxError('bad_app', `Duplicate action "${action.name}".`);
    names.add(action.name);
  }
  const lawIds = new Set<string>();
  for (const law of def.laws) {
    if (law.id.startsWith('crux/')) {
      throw new CruxError('bad_app', `Law id "${law.id}" uses the reserved "crux/" prefix.`);
    }
    if (lawIds.has(law.id)) throw new CruxError('bad_app', `Duplicate law "${law.id}".`);
    lawIds.add(law.id);
  }
  for (const name of def.open ?? []) {
    if (!names.has(name)) throw new CruxError('bad_app', `Open action "${name}" is not declared.`);
  }
  for (const [part, about] of Object.entries(def.outside ?? {})) {
    if (typeof about !== 'string' || about.trim() === '') {
      throw new CruxError('bad_app', `Outside part "${part}" needs one sentence saying who owns it.`);
    }
  }
  return brand({ ...def, ...(def.outside ? { outside: Object.freeze({ ...def.outside }) } : {}) }, 'app');
}
