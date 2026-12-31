import assert from 'node:assert/strict';
import test from 'node:test';
import { checkStore, defineAction, defineApp, defineCloud, defineFake, defineLaw, defineSim, memoryStore, runSim, type Principal } from '../src/index.js';

const owner: Principal = { kind: 'user', id: 'o', tenant: 'acme', roles: ['owner'] };
const system: Principal = { kind: 'system', id: 's' };
const bank = defineCloud({ name: 'bank', about: 'bank', ops: ['pay'], fields: { id: 'internal', note: 'public' } });

interface Shop {
  orders: Record<string, 'waiting' | 'paid'>;
  hook: number;
}

function shop(opts: { retry: boolean; leak?: boolean; laws?: ReturnType<typeof defineLaw<Shop>>[] }) {
  const app = defineApp<Shop>({
    name: 'shop',
    tenant: 'acme',
    init: () => ({ orders: {}, hook: 0 }),
    policy: () => ({ allow: true, reason: 'ok' }),
    personas: { owner },
    clouds: [bank],
    fields: { id: 'internal', email: 'pii', note: 'public' },
    laws: [
      defineLaw<Shop>({
        id: 'all-paid',
        statement: 'Once calm, every order is paid.',
        when: 'settled',
        check: (world) => Object.values(world.state.orders).every((status) => status === 'paid') || 'an order is still waiting',
      }),
      ...(opts.laws ?? []),
    ],
    actions: [
      defineAction<Shop>({
        name: 'order',
        about: 'order',
        run: (state, input: { id: string; email: string }) => {
          state.orders[input.id] = 'waiting';
          const note = opts.leak ? `for ${input.email}` : 'order';
          return { state, outcome: 'ordered', effects: [{ cloud: 'bank', op: 'pay', key: input.id, input: { id: input.id, note }, reply: 'paid' }] };
        },
      }),
      defineAction<Shop>({
        name: 'paid',
        about: 'paid',
        run: (state, reply: { key: string; status: string }) => {
          if (reply.status === 'ok') state.orders[reply.key] = 'paid';
          return { state, outcome: reply.status };
        },
      }),
      defineAction<Shop>({
        name: 'retry',
        about: 'retry',
        run: (state) => ({
          state,
          outcome: 'retried',
          effects: Object.entries(state.orders)
            .filter(([, status]) => status === 'waiting')
            .map(([id]) => ({ cloud: 'bank', op: 'pay', key: id, input: { id, note: 'retry' }, reply: 'paid' })),
        }),
      }),
      defineAction<Shop>({ name: 'hook', about: 'hook', run: (state) => ({ state: { ...state, hook: state.hook + 1 }, outcome: 'hooked' }) }),
    ],
  });
  return defineSim({
    app,
    fakes: {
      bank: defineFake<{ paid: string[] }>({
        init: () => ({ paid: [] }),
        handle: (cloud, effect) => ({
          cloud: { paid: [...new Set([...cloud.paid, effect.key])] },
          result: 'done',
          events: [{ action: 'hook', input: {}, as: { kind: 'webhook', id: 'bank', verified: true } }],
        }),
      }),
    },
    scenarios: (world) =>
      Object.keys(world.state.orders).length < 3
        ? [{ action: 'order', input: { id: `o${Object.keys(world.state.orders).length}`, email: 'alice@example.com' }, as: owner }]
        : [],
    settle: opts.retry ? () => [{ action: 'retry', as: system }] : undefined,
  });
}

const options = { seeds: 60, steps: 12, faultRate: 0.4 };

test('lost requests and lost replies are injected by the engine and break a naive app', () => {
  const result = runSim(shop({ retry: false }), options);
  assert.ok(result.failures.length > 0);
  assert.equal(result.failures[0]!.law, 'all-paid');
  assert.ok(result.faults.request_lost! > 0 && result.faults.reply_lost! > 0 && result.faults.reply_duplicated! > 0 && result.faults.provider_error! > 0);
  assert.ok(result.failures[0]!.trace.length > 0);
});

test('the same app with a retry job survives every run, and fake events are delivered', () => {
  const result = runSim(shop({ retry: true }), options);
  assert.deepEqual(result.failures, []);
  assert.ok(result.lawEvals['all-paid']! >= options.seeds, 'settled laws are evaluated in every run');
  assert.ok(result.actions.hook!.applied > 0);
});

test('laws see the state before the last step, and every command dispatched so far', () => {
  const seen = new Set<string>();
  let runs = 0;
  const observer = defineLaw<Shop>({
    id: 'observer',
    statement: 'prev and history describe the run.',
    when: 'always',
    check: (world) => {
      const { last, prev, history } = world;
      if (history.length === 1) runs++;
      if (!last || !prev) return 'a law runs after a step: last and prev are set';
      if (history[history.length - 1] !== last) return 'the last entry of history is last';
      for (const entry of history) seen.add(`${entry.who.kind}:${entry.action}`);
      // A paid order never goes back to waiting: a law on a transition.
      const regressed = Object.entries(prev.orders).find(([id, status]) => status === 'paid' && world.state.orders[id] !== 'paid');
      return regressed ? `order ${regressed[0]} was paid before ${last.action}` : true;
    },
  });
  const result = runSim(shop({ retry: true, laws: [observer] }), options);
  assert.deepEqual(result.failures, []);
  assert.equal(runs, options.seeds, 'history starts empty in every run');
  for (const kind of ['user:order', 'system:paid', 'webhook:hook', 'system:retry']) assert.ok(seen.has(kind), `${kind} is in the history`);
});

// A provider that is down for good: the fake answers an error on purpose, so the give-up path
// after three failures is reached in every run, not by luck.
test('a fake can fail on purpose, and the reply action receives status "error"', () => {
  interface Job { tries: number; outcome: string }
  const app = defineApp<Job>({
    name: 'job',
    tenant: 'acme',
    init: () => ({ tries: 0, outcome: 'none' }),
    policy: () => ({ allow: true, reason: 'ok' }),
    personas: { owner },
    clouds: [bank],
    laws: [],
    actions: [
      defineAction<Job>({
        name: 'start',
        about: 'start',
        run: (state) => ({ state: { tries: 1, outcome: 'started' }, outcome: 'started', effects: [{ cloud: 'bank', op: 'pay', key: 'k1', input: { id: 'k1' }, reply: 'answered' }] }),
      }),
      defineAction<Job>({
        name: 'answered',
        about: 'answered',
        run: (state, reply: { status: string; result: string }) => {
          if (reply.status === 'ok') return { state: { ...state, outcome: 'done' }, outcome: 'done' };
          if (state.tries >= 3) return { state: { ...state, outcome: 'gave_up' }, outcome: 'gave_up', output: reply.result };
          return { state: { ...state, tries: state.tries + 1 }, outcome: reply.status, effects: [{ cloud: 'bank', op: 'pay', key: `k${state.tries + 1}`, input: { id: 'k' }, reply: 'answered' }] };
        },
      }),
    ],
  });
  const outcomes = new Set<string>();
  const results = new Set<string>();
  const sim = defineSim({
    app: { ...app, laws: [defineLaw<Job>({ id: 'watch', statement: 'watch', when: 'always', check: (world) => {
      if (world.last) outcomes.add(world.last.outcome);
      if (world.last?.outcome === 'gave_up') results.add(String(world.last.output));
      return true;
    } })] },
    fakes: { bank: defineFake<{ calls: number }>({ init: () => ({ calls: 0 }), handle: (cloud) => ({ cloud: { calls: cloud.calls + 1 }, error: 'bank is down' }) }) },
    scenarios: (world) => (world.state.outcome === 'none' ? [{ action: 'start', as: owner }] : []),
  });
  const result = runSim(sim, { seeds: 20, steps: 8, faultRate: 0 });
  assert.deepEqual(result.failures, []);
  assert.ok(outcomes.has('error') && outcomes.has('gave_up'), [...outcomes].join(', '));
  assert.deepEqual([...results], ['bank is down'], "the fake's text is the result of the reply");
});

test('same seed, same run: digests are reproducible', () => {
  const a = runSim(shop({ retry: true }), options);
  const b = runSim(shop({ retry: true }), options);
  assert.deepEqual(Object.values(a.traces).map((t) => t.digests), Object.values(b.traces).map((t) => t.digests));
});

test('a sensitive value placed in a non-sensitive field of an effect is a leak', () => {
  const result = runSim(shop({ retry: true, leak: true }), options);
  assert.equal(result.failures[0]!.law, 'crux/no-leak');
});

test('a system that never becomes quiet fails the built-in settle law', () => {
  const app = defineApp<{ n: number }>({
    name: 'loop', tenant: 'acme', init: () => ({ n: 0 }), policy: () => ({ allow: true, reason: 'ok' }), personas: {}, clouds: [], laws: [],
    actions: [defineAction<{ n: number }>({ name: 'tick', about: 'tick', run: (state) => ({ state: { n: state.n + 1 }, outcome: 'ticked' }) })],
  });
  const sim = defineSim({ app, fakes: {}, scenarios: () => [{ action: 'tick', as: system }], settle: () => [{ action: 'tick', as: system }] });
  assert.equal(runSim(sim, { seeds: 1, steps: 3, faultRate: 0 }).failures[0]!.law, 'crux/settles');
});

test('what an action hands back is part of the behavior, and laws can read it', () => {
  const counter = (shown: (n: number) => number, lawful = true) => {
    const app = defineApp<{ n: number }>({
      name: 'counter', tenant: 'acme', init: () => ({ n: 0 }), policy: () => ({ allow: true, reason: 'ok' }), personas: {}, clouds: [],
      laws: [defineLaw<{ n: number }>({
        id: 'reads-are-true', statement: 'A read returns the value that is stored.', when: 'always',
        check: (world) => world.last?.action !== 'read' || !lawful || (world.last.output as { n: number }).n === world.state.n || 'the read lied',
      })],
      actions: [
        defineAction<{ n: number }>({ name: 'bump', about: 'bump', run: (state) => ({ state: { n: state.n + 1 }, outcome: 'bumped' }) }),
        defineAction<{ n: number }>({ name: 'read', about: 'read', run: (state) => ({ state, outcome: 'read', output: { n: shown(state.n) } }) }),
      ],
    });
    return defineSim({ app, fakes: {}, scenarios: () => [{ action: 'bump', as: system }, { action: 'read', as: system }] });
  };
  const run = { seeds: 3, steps: 8, faultRate: 0 };
  const honest = runSim(counter((n) => n), run);
  assert.equal(honest.failures.length, 0);
  assert.equal(runSim(counter((n) => n + 1), run).failures[0]!.law, 'reads-are-true');
  // With no law on it, a different output is still a different behavior for `crux pr`.
  assert.notDeepEqual(runSim(counter((n) => n + 1, false), run).traces[1]!.digests, runSim(counter((n) => n, false), run).traces[1]!.digests);
});

test('checkStore: a faithful store passes, a store that alters a value is reported with the path', async () => {
  const sim = shop({ retry: true });
  const faithful = await checkStore(sim, () => memoryStore<Shop>(), { seeds: 3 });
  assert.ok(faithful.states > 10);
  assert.deepEqual(faithful.issues, []);

  // A store that loses the type of a number, as a careless column mapping would.
  const lossy = () => {
    const inner = memoryStore<Shop>();
    return { transact: ((step) => inner.transact((saved) => step(saved && { ...saved, state: { ...saved.state, hook: String(saved.state.hook) as unknown as number } }))) as typeof inner.transact };
  };
  const broken = await checkStore(sim, lossy, { seeds: 3 });
  assert.equal(broken.issues.length, 3, 'one issue per run, at the first state that differs');
  assert.equal(broken.issues[0]!.where, 'state.hook');

  const refusing = await checkStore(sim, () => ({ transact: async () => { throw new Error('constraint violated'); } }), { seeds: 1 });
  assert.match(refusing.issues[0]!.read, /constraint violated/);
});
