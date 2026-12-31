/**
 * The kernel: a pure function from (state, command) to (state, effects, logs).
 * It is the only path into an application, in simulation and in production alike.
 *
 *   guard  -> built-in denials (anonymous, cross-tenant, unverified webhook) + app policy
 *   run    -> the action, on a private copy of the state
 *   vet    -> every effect must target a declared cloud, op, and field
 *   mask   -> logs are masked deeply by field sensitivity and scrubbed of input secrets
 */
import {
  CruxError,
  type AppDef,
  type Command,
  type Ctx,
  type Decision,
  type Effect,
  type Json,
  type JsonObject,
  type Level,
  type Principal,
} from './types.js';

export const MASKED: Readonly<Record<'pii' | 'secret' | 'unknown', string>> = {
  pii: '[pii]',
  secret: '[secret]',
  unknown: '[unclassified]',
};

/** Canonical JSON: sorted keys, and a hard error on anything that is not plain data. */
export function canonical(value: unknown, path = '$'): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'string':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new CruxError('not_json', `Non-finite number at ${path}.`);
      return Object.is(value, -0) ? '0' : String(value);
    case 'object':
      break;
    default:
      throw new CruxError('not_json', `Value of type ${typeof value} at ${path} is not JSON.`);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item, i) => canonical(item, `${path}[${i}]`)).join(',')}]`;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    throw new CruxError('not_json', `Non-plain object at ${path} (state must be plain JSON).`);
  }
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    if (record[key] === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonical(record[key], `${path}.${key}`)}`);
  }
  return `{${parts.join(',')}}`;
}

/** The first outside part that differs between two states, if any. */
export function changedOutside<S>(app: AppDef<S>, before: S, after: S): string | undefined {
  const read = (state: S, part: string): string => canonical((state as Record<string, unknown>)[part] ?? null);
  return Object.keys(app.outside ?? {}).find((part) => read(before, part) !== read(after, part));
}

/** Field sensitivity for the whole app: the strictest level wins across clouds and app fields. */
const levelCache = new WeakMap<object, Record<string, Level>>();

export function fieldLevels(app: AppDef<never> | AppDef<unknown>): Record<string, Level> {
  const cached = levelCache.get(app);
  if (cached) return cached;
  const rank: Record<Level, number> = { public: 0, internal: 1, pii: 2, secret: 3 };
  const merged: Record<string, Level> = {};
  const sources = [app.fields ?? {}, ...app.clouds.map((cloud) => cloud.fields)];
  for (const source of sources) {
    for (const [field, level] of Object.entries(source)) {
      const current = merged[field];
      if (!current || rank[level] > rank[current]) merged[field] = level;
    }
  }
  levelCache.set(app, merged);
  return merged;
}

/** Collects every string stored under a `pii` or `secret` key, at any depth. */
export function sensitiveValues(input: Json, levels: Record<string, Level>, out = new Set<string>()): Set<string> {
  const walk = (value: Json, sensitive: boolean): void => {
    if (typeof value === 'string') {
      if (sensitive && value.length >= 4) out.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, sensitive);
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        const level = levels[key];
        walk(child, sensitive || level === 'pii' || level === 'secret');
      }
    }
  };
  walk(input, false);
  return out;
}

function scrub(text: string, tainted: ReadonlySet<string>): string {
  let out = text;
  for (const value of tainted) {
    if (out.includes(value)) out = out.split(value).join(MASKED.pii);
  }
  return out;
}

/**
 * Deep masking. A value is shown only when its nearest classified key is `public` or
 * `internal`; `pii` and `secret` are masked; anything without a classification is masked too.
 * Strings that survive are additionally scrubbed of the sensitive values of the current input.
 */
export function mask(
  record: JsonObject,
  levels: Record<string, Level>,
  tainted: ReadonlySet<string> = new Set(),
): JsonObject {
  const walk = (value: Json, level: Level | undefined): Json => {
    if (Array.isArray(value)) return value.map((item) => walk(item, level));
    if (value && typeof value === 'object') {
      const out: JsonObject = {};
      for (const [key, child] of Object.entries(value)) out[key] = walk(child, levels[key] ?? level);
      return out;
    }
    if (value === null) return null;
    if (level === 'secret') return MASKED.secret;
    if (level === 'pii') return MASKED.pii;
    if (level === undefined) return MASKED.unknown;
    return typeof value === 'string' ? scrub(value, tainted) : value;
  };
  return walk(record, undefined) as JsonObject;
}

/** Built-in denials that no policy can loosen, followed by the application policy. */
export function guard<S>(app: AppDef<S>, who: Principal, action: string, tenant: string): Decision {
  const isOpen = (app.open ?? []).includes(action);
  if (who.kind === 'anonymous' && !isOpen) return { allow: false, reason: 'anonymous' };
  if (who.kind === 'webhook' && who.verified !== true) return { allow: false, reason: 'unverified_webhook' };
  if ((who.kind === 'user' || who.kind === 'agent') && who.tenant !== tenant && !isOpen) {
    return { allow: false, reason: 'cross_tenant' };
  }
  const decision = app.policy(who, action, tenant);
  return decision.allow === true
    ? { allow: true, reason: decision.reason }
    : { allow: false, reason: decision.reason || 'denied' };
}

function vetEffect<S>(app: AppDef<S>, effect: Effect, action: string): void {
  const fail = (why: string): never => {
    throw new CruxError('bad_effect', `Action "${action}" emitted an invalid effect: ${why}.`);
  };
  const cloud = app.clouds.find((candidate) => candidate.name === effect.cloud);
  if (!cloud) return fail(`cloud "${effect.cloud}" is not declared`);
  if (!cloud.ops.includes(effect.op)) fail(`op "${effect.op}" is not declared on "${cloud.name}"`);
  if (typeof effect.key !== 'string' || effect.key.length === 0) fail('missing idempotency key');
  for (const field of Object.keys(effect.input)) {
    if (!(field in cloud.fields)) fail(`field "${field}" is not declared on "${cloud.name}"`);
  }
  if (effect.reply !== undefined && !app.actions.some((a) => a.name === effect.reply)) {
    fail(`reply action "${effect.reply}" is not declared`);
  }
}

export interface DispatchResult<S> {
  readonly state: S;
  readonly outcome: string;
  readonly denied: boolean;
  readonly effects: readonly Effect[];
  readonly logs: readonly JsonObject[];
  /** Data the action hands back to its caller. Absent when the action returned none. */
  readonly output?: Json;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The single entry point. Pure: same inputs, same outputs. */
export function dispatch<S>(
  app: AppDef<S>,
  state: S,
  command: Command,
  clock: { now: number; seq: number },
): DispatchResult<S> {
  const tenant = command.tenant ?? app.tenant;
  const input = command.input ?? {};
  const levels = fieldLevels(app as AppDef<unknown>);
  const tainted = sensitiveValues(input, levels);
  const audit = (outcome: string): JsonObject =>
    mask({ event: 'dispatch', action: command.action, actor: command.who.kind, outcome }, AUDIT_LEVELS);

  const action = app.actions.find((candidate) => candidate.name === command.action);
  if (!action) {
    return { state, outcome: 'denied:unknown_action', denied: true, effects: [], logs: [audit('denied:unknown_action')] };
  }
  const decision = guard(app, command.who, command.action, tenant);
  if (!decision.allow) {
    const outcome = `denied:${decision.reason}`;
    return { state, outcome, denied: true, effects: [], logs: [audit(outcome)] };
  }

  const ctx: Ctx = { who: command.who, tenant, now: clock.now, seq: clock.seq };
  const step = action.run(clone(state), clone(input), ctx);
  if (!step || typeof step.outcome !== 'string') {
    throw new CruxError('bad_step', `Action "${action.name}" must return { state, outcome }.`);
  }
  const effects = [...(step.effects ?? [])];
  for (const effect of effects) vetEffect(app, effect, action.name);
  const logs = [audit(step.outcome), ...(step.log ?? []).map((record) => mask(record, levels, tainted))];
  const result: DispatchResult<S> = { state: step.state, outcome: step.outcome, denied: false, effects, logs };
  if (step.output === undefined) return result;
  canonical(step.output, '$.output'); // plain data only, like Python's and Rust's kernels
  return { ...result, output: clone(step.output) as Json };
}

const AUDIT_LEVELS: Record<string, Level> = {
  event: 'public',
  action: 'public',
  actor: 'public',
  outcome: 'public',
};

/** Principals every app is tested against, whatever its own personas are. */
export function builtinAdversaries(tenant: string): Record<string, Principal> {
  return {
    '!anonymous': { kind: 'anonymous', id: 'anon' },
    '!other-tenant-owner': { kind: 'user', id: 'intruder', tenant: `${tenant}~other`, roles: ['owner', 'admin'] },
    '!unverified-webhook': { kind: 'webhook', id: 'spoof', verified: false },
  };
}

export interface PolicyMatrix {
  readonly personas: readonly string[];
  readonly actions: readonly string[];
  /** cells[action][persona] = "allow" or the denial reason. */
  readonly cells: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** Who may do what: every action against every persona and built-in adversary. */
export function policyMatrix<S>(app: AppDef<S>): PolicyMatrix {
  const people = { ...app.personas, ...builtinAdversaries(app.tenant) };
  const cells: Record<string, Record<string, string>> = {};
  for (const action of app.actions) {
    const row: Record<string, string> = {};
    for (const [name, who] of Object.entries(people)) {
      const decision = guard(app, who, action.name, app.tenant);
      row[name] = decision.allow ? 'allow' : decision.reason;
    }
    cells[action.name] = row;
  }
  return { personas: Object.keys(people), actions: app.actions.map((a) => a.name), cells };
}
