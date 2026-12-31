import assert from 'node:assert/strict';
import test from 'node:test';
import { createRuntime, defineAction, defineApp, defineCloud, memoryStore, type Effect, type JsonObject, type Principal } from '../src/index.js';
import { classify, DEFAULT_CONFIG, parseConfig } from '../src/verify/zones.js';

const owner: Principal = { kind: 'user', id: 'o', tenant: 'acme', roles: ['owner'] };

const app = defineApp<{ status: string; tries: number }>({
  name: 'pay',
  tenant: 'acme',
  init: () => ({ status: 'new', tries: 0 }),
  policy: () => ({ allow: true, reason: 'ok' }),
  personas: { owner },
  clouds: [defineCloud({ name: 'bank', about: 'bank', ops: ['pay'], fields: { amount: 'internal' } })],
  fields: { amount: 'internal' },
  laws: [],
  actions: [
    defineAction({
      name: 'pay',
      about: 'pay',
      run: (state) => ({
        state: { status: 'waiting', tries: state.tries + 1 },
        outcome: 'started',
        effects: [{ cloud: 'bank', op: 'pay', key: 'p1', input: { amount: 5 }, reply: 'done' }],
        log: [{ amount: 5, card: '4242' }],
      }),
    }),
    defineAction({ name: 'status', about: 'status', run: (state) => ({ state, outcome: 'read', output: { status: state.status, tries: state.tries } }) }),
    defineAction({ name: 'done', about: 'done', run: (state, reply: { status: string; result: string }) => ({ state: { ...state, status: reply.status }, outcome: reply.status, output: { receipt: reply.result } }) }),
  ],
});

test('production runtime: same kernel, real adapter, reply dispatched, logs masked', async () => {
  const calls: Effect[] = [];
  const logs: JsonObject[] = [];
  const store = memoryStore<{ status: string; tries: number }>();
  const runtime = createRuntime(app, { store, log: (r) => logs.push(r), now: () => 7, adapters: { bank: async (effect) => (calls.push(effect), 'receipt') } });
  const answer = await runtime.dispatch({ action: 'pay', who: owner });
  // The caller gets what the reply action handed back once the provider answered.
  assert.deepEqual(answer, { outcome: 'started', denied: false, output: { receipt: 'receipt' }, replies: [{ action: 'done', outcome: 'ok', output: { receipt: 'receipt' } }] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.key, 'p1');
  assert.equal(store.peek()!.status, 'ok');
  assert.deepEqual(store.outbox(), []);
  assert.ok(JSON.stringify(logs).includes('[unclassified]') && !JSON.stringify(logs).includes('4242'));
  const denied = await runtime.dispatch({ action: 'pay', who: { kind: 'anonymous', id: 'a' } });
  assert.equal(denied.denied, true);
});

test('production runtime: a failing adapter becomes an "error" reply, a slow one a "timeout"', async () => {
  const failing = memoryStore<{ status: string; tries: number }>();
  await createRuntime(app, { store: failing, adapters: { bank: async () => { throw new Error('down'); } } }).dispatch({ action: 'pay', who: owner });
  assert.equal(failing.peek()!.status, 'error');
  const slow = memoryStore<{ status: string; tries: number }>();
  await createRuntime(app, { store: slow, timeoutMs: 10, adapters: { bank: () => new Promise((resolve) => setTimeout(() => resolve('late'), 200)) } }).dispatch({ action: 'pay', who: owner });
  assert.equal(slow.peek()!.status, 'timeout');
});

test('production runtime: a fire-and-forget effect whose adapter fails is dropped and logged', async () => {
  type State = { sent: number };
  const notify = defineApp<State>({
    name: 'notify',
    tenant: 'acme',
    init: () => ({ sent: 0 }),
    policy: () => ({ allow: true, reason: 'ok' }),
    personas: { owner },
    clouds: [defineCloud({ name: 'mail', about: 'mail', ops: ['send'], fields: { to: 'pii' } })],
    laws: [],
    actions: [
      defineAction({
        name: 'notify',
        about: 'notify',
        run: (state, _input, ctx) => ({ state: { sent: state.sent + 1 }, outcome: 'sent', effects: [{ cloud: 'mail', op: 'send', key: `m${ctx.seq}`, input: { to: 'a@b.c' } }] }),
      }),
    ],
  });
  for (const [adapter, status] of [[async () => { throw new Error('smtp down for a@b.c'); }, 'error'], [() => new Promise<string>(() => {}), 'timeout']] as const) {
    const logs: JsonObject[] = [];
    const store = memoryStore<State>();
    const answer = await createRuntime(notify, { store, timeoutMs: 5, log: (record) => logs.push(record), adapters: { mail: adapter } }).dispatch({ action: 'notify', who: owner });
    assert.deepEqual(answer, { outcome: 'sent', denied: false });
    assert.deepEqual(store.outbox(), [], 'no action can receive the failure: the effect is not retried');
    assert.deepEqual(logs.filter((record) => record.event === 'effect_lost'), [{ event: 'effect_lost', cloud: 'mail', op: 'send', key: 'm1', status }]);
    assert.ok(!JSON.stringify(logs).includes('a@b.c'), 'the error text is not logged');
  }
  const logs: JsonObject[] = [];
  await createRuntime(notify, { store: memoryStore<State>(), log: (record) => logs.push(record), adapters: { mail: async () => 'queued' } }).dispatch({ action: 'notify', who: owner });
  assert.deepEqual(logs.filter((record) => record.event === 'effect_lost'), [], 'a delivered effect is not reported');
});

test('production runtime: an effect left pending by a crash is delivered again by recover()', async () => {
  type State = { status: string; tries: number };
  const store = memoryStore<State>();
  const calls: string[] = [];
  const bank = async (effect: Effect) => (calls.push(effect.key), 'receipt');
  // The process dies after the provider answered and before the answer is saved.
  let transactions = 0;
  const dying = { transact: ((step) => (++transactions === 2 ? Promise.reject(new Error('process died')) : store.transact(step))) as typeof store.transact };
  await assert.rejects(createRuntime(app, { store: dying, adapters: { bank } }).dispatch({ action: 'pay', who: owner }), /process died/);
  assert.equal(store.peek()!.status, 'waiting');
  assert.deepEqual(store.outbox().map((effect) => effect.key), ['p1'], 'the effect survives the crash');

  const restarted = createRuntime(app, { store, adapters: { bank } });
  assert.equal(await restarted.recover(), 1);
  assert.equal(store.peek()!.status, 'ok');
  assert.deepEqual(store.outbox(), []);
  assert.deepEqual(calls, ['p1', 'p1'], 'delivered at least once, with the same idempotency key');
  assert.equal(await restarted.recover(), 0);
});

test('production runtime: ctx.seq continues across runtimes, and a reply is applied once', async () => {
  type State = { status: string; tries: number };
  const store = memoryStore<State>();
  const adapters = { bank: async () => 'receipt' };
  await createRuntime(app, { store, adapters }).dispatch({ action: 'pay', who: owner });
  assert.equal(store.seq(), 2, 'the command and its reply');
  await createRuntime(app, { store, adapters }).dispatch({ action: 'pay', who: owner });
  assert.equal(store.seq(), 4, 'a new runtime does not start again from zero');

  // Two processes recover the same pending effect: only one reply may be applied.
  await store.transact((saved) => ({ save: { ...saved!, outbox: [{ cloud: 'bank', op: 'pay', key: 'p9', input: { amount: 5 }, reply: 'done' }] }, value: null }));
  await Promise.all([createRuntime(app, { store, adapters }).recover(), createRuntime(app, { store, adapters }).recover()]);
  assert.equal(store.seq(), 5);
  assert.deepEqual(store.outbox(), []);
});

test('production runtime: a slow provider can have its own timeout', async () => {
  const store = memoryStore<{ status: string; tries: number }>();
  const bank = () => new Promise<string>((resolve) => setTimeout(() => resolve('late'), 60));
  await createRuntime(app, { store, timeoutMs: 5, timeouts: { bank: 2_000 }, adapters: { bank } }).dispatch({ action: 'pay', who: owner });
  assert.equal(store.peek()!.status, 'ok');
});

test('production runtime: an action hands data back, and a query reads under the same guard without writing', async () => {
  const store = memoryStore<{ status: string; tries: number }>();
  const runtime = createRuntime(app, { store, adapters: { bank: async () => 'receipt' } });
  assert.deepEqual(await runtime.query({ action: 'status', who: owner }), { outcome: 'read', denied: false, output: { status: 'new', tries: 0 } });
  assert.equal(store.peek(), undefined, 'a query writes nothing');
  assert.equal(store.seq(), 0);
  assert.equal((await runtime.query({ action: 'status', who: { kind: 'anonymous', id: 'a' } })).denied, true);
  await assert.rejects(runtime.query({ action: 'pay', who: owner }), /not_a_query|changes the state/);
  await runtime.dispatch({ action: 'pay', who: owner });
  assert.deepEqual((await runtime.dispatch({ action: 'status', who: owner })).output, { status: 'ok', tries: 1 });
});

test('zones: first match wins, hidden files are control, unknown files need a human', () => {
  const zone = (file: string) => classify(DEFAULT_CONFIG, file);
  assert.equal(zone('.github/workflows/ci.yml'), 'control');
  assert.equal(zone('.claude/settings.json'), 'control');
  assert.equal(zone('packages/a/AGENTS.md'), 'control');
  assert.equal(zone('README.md'), 'docs');
  assert.equal(zone('src/laws/a/b.ts'), 'spec');
  assert.equal(zone('src/clouds/stripe/contract.ts'), 'spec');
  assert.equal(zone('src/clouds/stripe/fake.ts'), 'sim');
  assert.equal(zone('src/clouds/stripe/adapter.ts'), 'edge');
  assert.equal(zone('src/actions/x.ts'), 'pure');
  assert.equal(zone('src/actions/x.test.ts'), 'sim');
  assert.equal(zone('src/other.ts'), 'unknown');
  assert.throws(() => parseConfig('{"version":1,"simulation":{"seeds":0}}'), /positive/);
});
