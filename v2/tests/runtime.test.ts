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
    defineAction({ name: 'done', about: 'done', run: (state, reply: { status: string }) => ({ state: { ...state, status: reply.status }, outcome: reply.status }) }),
  ],
});

test('production runtime: same kernel, real adapter, reply dispatched, logs masked', async () => {
  const calls: Effect[] = [];
  const logs: JsonObject[] = [];
  const store = memoryStore<{ status: string; tries: number }>();
  const runtime = createRuntime(app, { store, log: (r) => logs.push(r), now: () => 7, adapters: { bank: async (effect) => (calls.push(effect), 'receipt') } });
  const answer = await runtime.dispatch({ action: 'pay', who: owner });
  assert.deepEqual(answer, { outcome: 'started', denied: false });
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
