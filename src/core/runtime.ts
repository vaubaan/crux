/**
 * Production runtime: the same kernel, real adapters.
 *
 *   load state -> kernel.dispatch -> save state + outbox -> run effects -> dispatch replies
 *
 * Commands are processed one at a time, so the state has a single writer.
 */
import { dispatch } from './kernel.js';
import type { AppDef, Command, Effect, EffectReply, Json, JsonObject, Principal } from './types.js';

/** Performs one effect against the real service. Throwing means "failed"; hanging means "timeout". */
export type Adapter = (effect: Effect) => Promise<Json>;

export interface Store<S> {
  load: () => Promise<S | undefined>;
  /** Must persist the state and the pending effects atomically. */
  save: (state: S, outbox: readonly Effect[]) => Promise<void>;
}

export interface RuntimeOptions<S> {
  readonly adapters: Readonly<Record<string, Adapter>>;
  readonly store: Store<S>;
  readonly log?: (record: JsonObject) => void;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

export interface Runtime {
  /** Resolves once the command and every effect and reply it triggered have been processed. */
  dispatch: (command: Command) => Promise<{ outcome: string; denied: boolean }>;
}

export function memoryStore<S>(): Store<S> & { peek: () => S | undefined; outbox: () => readonly Effect[] } {
  let saved: S | undefined;
  let pending: readonly Effect[] = [];
  return {
    load: async () => saved,
    save: async (state, outbox) => {
      saved = state;
      pending = outbox;
    },
    peek: () => saved,
    outbox: () => pending,
  };
}

const REPLY_PRINCIPAL: Principal = { kind: 'system', id: 'crux:reply' };

export function createRuntime<S>(app: AppDef<S>, opts: RuntimeOptions<S>): Runtime {
  const clock = opts.now ?? (() => Date.now());
  const timeoutMs = opts.timeoutMs ?? 10_000;
  let seq = 0;
  let tail: Promise<unknown> = Promise.resolve();

  const callAdapter = async (effect: Effect): Promise<EffectReply> => {
    const adapter = opts.adapters[effect.cloud];
    if (!adapter) return { key: effect.key, status: 'error', result: `no adapter for ${effect.cloud}` };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<EffectReply>((resolve) => {
      timer = setTimeout(() => resolve({ key: effect.key, status: 'timeout', result: null }), timeoutMs);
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

  const handle = async (first: Command): Promise<{ outcome: string; denied: boolean }> => {
    const queue: Command[] = [first];
    let answer: { outcome: string; denied: boolean } | undefined;
    while (queue.length > 0) {
      const command = queue.shift()!;
      const state = (await opts.store.load()) ?? app.init();
      const result = dispatch(app, state, command, { now: clock(), seq: ++seq });
      await opts.store.save(result.state, result.effects);
      for (const record of result.logs) opts.log?.(record);
      answer ??= { outcome: result.outcome, denied: result.denied };
      for (const effect of result.effects) {
        const reply = await callAdapter(effect);
        if (effect.reply) {
          queue.push({ action: effect.reply, input: reply as unknown as JsonObject, who: REPLY_PRINCIPAL });
        }
      }
      if (result.effects.length > 0) await opts.store.save(result.state, []);
    }
    return answer!;
  };

  return {
    dispatch: (command) => {
      const run = tail.then(() => handle(command));
      tail = run.catch(() => undefined);
      return run;
    },
  };
}
