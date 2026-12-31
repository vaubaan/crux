/**
 * Production runtime: the same kernel, real adapters.
 *
 *   one transaction:  read saved -> kernel.dispatch -> write state + pending effects + counter
 *   then, outside it: call the adapter of each pending effect
 *   one transaction:  dispatch the reply and remove the effect from the pending list
 *
 * A crash between two transactions loses nothing: the effect is still pending, and
 * `recover()` delivers it again. Delivery is therefore "at least once": adapters must
 * use `effect.key` to make a repeated call harmless.
 *
 * An effect without `reply` is fire-and-forget: it leaves the pending list once its
 * adapter has been called, even when the call failed, since no action would receive the
 * failure. The simulation loses such effects too. The runtime logs the loss as
 * `{ event: 'effect_lost', cloud, op, key, status }`, without the error text, which is not masked.
 *
 * A step that changes an outside part of the app (`AppDef.outside`) is refused with
 * `CruxError('outside_part_changed')`, and nothing of it is saved.
 */
import { canonical, changedOutside, dispatch, type DispatchResult } from './kernel.js';
import { CruxError } from './types.js';
import type { AppDef, Command, Effect, EffectReply, Json, JsonObject, Principal } from './types.js';

/** Performs one effect against the real service. Throwing means "failed"; hanging means "timeout". */
export type Adapter = (effect: Effect) => Promise<Json>;

/** Everything the runtime keeps for one state: a store saves it as a whole. */
export interface Saved<S> {
  readonly state: S;
  /** Effects decided but not yet answered. They survive a crash. */
  readonly outbox: readonly Effect[];
  /** Number of commands dispatched so far: `ctx.seq` continues from here in any process. */
  readonly seq: number;
}

/**
 * One store holds one state: one tenant, one order, one document. For many states,
 * create one store per key (and one runtime per store; a runtime is cheap).
 */
export interface Store<S> {
  /**
   * Reads what is saved, calls `step`, and writes what it returns under `save`
   * (nothing is written when `save` is absent). The read and the write must be atomic
   * and exclusive: no other writer, in this process or another, may come in between.
   * In SQL: one transaction that locks the row. `step` is synchronous and has no
   * side effect, so a store may call it again after a conflict.
   */
  transact: <T>(step: (saved: Saved<S> | undefined) => { save?: Saved<S>; value: T }) => Promise<T>;
}

export interface RuntimeOptions<S> {
  readonly adapters: Readonly<Record<string, Adapter>>;
  readonly store: Store<S>;
  readonly log?: (record: JsonObject) => void;
  readonly now?: () => number;
  /** How long an adapter may take before its effect is answered "timeout". Default 10 seconds. */
  readonly timeoutMs?: number;
  /** Per-cloud override of `timeoutMs`, for providers that are slow by nature. */
  readonly timeouts?: Readonly<Record<string, number>>;
}

/** What one action of the chain did. */
export interface ReplyAnswer {
  readonly action: string;
  readonly outcome: string;
  readonly output?: Json;
}

/**
 * What the caller gets back. `outcome` and `denied` are those of the command itself.
 * `output` is the last data handed back along the chain: by the command, or by a reply
 * action that received a provider's answer. `replies` lists every reply action that ran.
 */
export interface Answer {
  readonly outcome: string;
  readonly denied: boolean;
  readonly output?: Json;
  readonly replies?: readonly ReplyAnswer[];
}

export interface Runtime {
  /** Resolves once the command and every effect and reply it triggered have been processed. */
  dispatch: (command: Command) => Promise<Answer>;
  /**
   * A read: the same guard and the same action code, and nothing is written. Rejects
   * with `not_a_query` if the action changes the state or asks for an effect.
   */
  query: (command: Command) => Promise<Answer>;
  /**
   * Delivers the effects a previous process left pending. Call it when a process
   * starts, and on a schedule if processes are short-lived. Resolves with the number
   * of effects delivered again.
   */
  recover: () => Promise<number>;
}

export function memoryStore<S>(): Store<S> & { peek: () => S | undefined; outbox: () => readonly Effect[]; seq: () => number } {
  let saved: Saved<S> | undefined;
  return {
    transact: async (step) => {
      const { save, value } = step(saved);
      if (save) saved = save;
      return value;
    },
    peek: () => saved?.state,
    outbox: () => saved?.outbox ?? [],
    seq: () => saved?.seq ?? 0,
  };
}

const answer = <S>(result: DispatchResult<S>): Answer =>
  result.output === undefined ? { outcome: result.outcome, denied: result.denied } : { outcome: result.outcome, denied: result.denied, output: result.output };

const REPLY_PRINCIPAL: Principal = { kind: 'system', id: 'crux:reply' };

/**
 * An action may not change a part another flow owns. Compared within one dispatch only:
 * the store reloads such a part on every transaction, and it may change in between.
 */
function refuseOutside<S>(app: AppDef<S>, action: string, before: S, after: S): void {
  const part = changedOutside(app, before, after);
  if (part !== undefined) {
    throw new CruxError('outside_part_changed', `Action "${action}" changed "${part}", a part owned elsewhere (${app.outside![part]}). Nothing was saved.`);
  }
}

export function createRuntime<S>(app: AppDef<S>, opts: RuntimeOptions<S>): Runtime {
  const clock = opts.now ?? (() => Date.now());
  let tail: Promise<unknown> = Promise.resolve();

  const callAdapter = async (effect: Effect): Promise<EffectReply> => {
    const adapter = opts.adapters[effect.cloud];
    if (!adapter) return { key: effect.key, status: 'error', result: `no adapter for ${effect.cloud}` };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<EffectReply>((resolve) => {
      timer = setTimeout(() => resolve({ key: effect.key, status: 'timeout', result: null }), opts.timeouts?.[effect.cloud] ?? opts.timeoutMs ?? 10_000);
    });
    const call = adapter(effect).then(
      (result): EffectReply => ({ key: effect.key, status: 'ok', result }),
      (error: unknown): EffectReply => ({ key: effect.key, status: 'error', result: String(error) }),
    );
    try {
      return await Promise.race([call, timeout]);
    } finally {
      clearTimeout(timer);
    }
  };

  /**
   * One transaction: optionally removes an answered effect from the pending list, then
   * dispatches a command. Resolves with nothing when the effect was no longer pending:
   * another process answered it first, and its reply must not be applied twice.
   */
  const apply = async (command: Command | undefined, answered?: string): Promise<DispatchResult<S> | undefined> => {
    const result = await opts.store.transact<DispatchResult<S> | undefined>((saved) => {
      const before = saved ?? { state: app.init(), outbox: [], seq: 0 };
      const outbox = answered === undefined ? before.outbox : before.outbox.filter((effect) => effect.key !== answered);
      if (answered !== undefined && outbox.length === before.outbox.length) return { value: undefined };
      if (!command) return { save: { ...before, outbox }, value: undefined };
      const seq = before.seq + 1;
      const step = dispatch(app, before.state, command, { now: clock(), seq });
      refuseOutside(app, command.action, before.state, step.state);
      const added = step.effects.filter((effect) => outbox.every((pending) => pending.key !== effect.key));
      return { save: { state: step.state, outbox: [...outbox, ...added], seq }, value: step };
    });
    for (const record of result?.logs ?? []) opts.log?.(record);
    return result;
  };

  /** Calls the adapters of a batch of effects, applies their replies, and goes on with the effects those produce. */
  const deliver = async (first: readonly Effect[]): Promise<ReplyAnswer[]> => {
    const ran: ReplyAnswer[] = [];
    let batch = first;
    while (batch.length > 0) {
      const replies: [Effect, EffectReply][] = [];
      for (const effect of batch) replies.push([effect, await callAdapter(effect)]);
      const next: Effect[] = [];
      for (const [effect, reply] of replies) {
        const command = effect.reply ? { action: effect.reply, input: reply as unknown as JsonObject, who: REPLY_PRINCIPAL } : undefined;
        const result = await apply(command, effect.key);
        if (!command && reply.status !== 'ok') opts.log?.({ event: 'effect_lost', cloud: effect.cloud, op: effect.op, key: effect.key, status: reply.status });
        if (result && command) ran.push({ action: command.action, outcome: result.outcome, ...(result.output === undefined ? {} : { output: result.output }) });
        next.push(...(result?.effects ?? []));
      }
      batch = next;
    }
    return ran;
  };

  const queued = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work);
    tail = run.catch(() => undefined);
    return run;
  };

  return {
    dispatch: (command) =>
      queued(async () => {
        const result = (await apply(command))!;
        const replies = await deliver(result.effects);
        const last = [...replies].reverse().find((reply) => reply.output !== undefined);
        const own = answer(result);
        return replies.length === 0 ? own : { ...own, ...(last ? { output: last.output } : {}), replies };
      }),
    query: (command) =>
      queued(async () => {
        const result = await opts.store.transact((saved) => {
          const before = saved ?? { state: app.init(), outbox: [], seq: 0 };
          const step = dispatch(app, before.state, command, { now: clock(), seq: before.seq + 1 });
          if (step.effects.length > 0 || canonical(step.state as Json) !== canonical(before.state as Json)) {
            throw new CruxError('not_a_query', `Action "${command.action}" changes the state or asks for an effect: use dispatch.`);
          }
          return { value: step };
        });
        for (const record of result.logs) opts.log?.(record);
        return answer(result);
      }),
    recover: () =>
      queued(async () => {
        const pending = await opts.store.transact((saved) => ({ value: saved?.outbox ?? [] }));
        await deliver(pending);
        return pending.length;
      }),
  };
}
