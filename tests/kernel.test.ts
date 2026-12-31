import assert from 'node:assert/strict';
import test from 'node:test';
import { canonical, defineAction, defineApp, defineCloud, dispatch, mask, policyMatrix, type Principal } from '../src/index.js';

const owner: Principal = { kind: 'user', id: 'o', tenant: 'acme', roles: ['owner'] };
const cloud = defineCloud({ name: 'mail', about: 'mail', ops: ['send'], fields: { to: 'pii', subject: 'public' } });
const makeApp = (effectField = 'to') =>
  defineApp<{ n: number }>({
    name: 't',
    tenant: 'acme',
    init: () => ({ n: 0 }),
    policy: (who) => ({ allow: who.kind !== 'agent', reason: 'p' }),
    personas: { owner },
    clouds: [cloud],
    fields: { email: 'pii', note: 'public', token: 'secret' },
    laws: [],
    actions: [
      defineAction({
        name: 'bump',
        about: 'bump',
        run: (state, input: { email?: string }) => {
          state.n += 1;
          return {
            state,
            outcome: 'bumped',
            effects: [{ cloud: 'mail', op: 'send', key: 'k', input: { [effectField]: 'x' } }],
            log: [{ note: `hello ${input.email ?? ''}`, nested: { email: 'deep@example.com', token: 't0ken' }, stray: 'value' }],
          };
        },
      }),
    ],
  });

test('built-in denials come before the policy and cannot be loosened by it', () => {
  const app = makeApp();
  const run = (who: Principal) => dispatch(app, app.init(), { action: 'bump', who }, { now: 1, seq: 1 }).outcome;
  assert.equal(run(owner), 'bumped');
  assert.equal(run({ kind: 'anonymous', id: 'a' }), 'denied:anonymous');
  assert.equal(run({ kind: 'user', id: 'x', tenant: 'rival', roles: ['owner'] }), 'denied:cross_tenant');
  assert.equal(run({ kind: 'webhook', id: 'w', verified: false }), 'denied:unverified_webhook');
  assert.equal(run({ kind: 'agent', id: 'a', tenant: 'acme' }), 'denied:p');
  assert.equal(dispatch(app, app.init(), { action: 'nope', who: owner }, { now: 1, seq: 1 }).outcome, 'denied:unknown_action');
});

test('the action works on a copy: a denied or failed step never touches the caller state', () => {
  const app = makeApp();
  const state = app.init();
  const result = dispatch(app, state, { action: 'bump', who: owner }, { now: 1, seq: 1 });
  assert.equal(state.n, 0);
  assert.equal(result.state.n, 1);
});

test('logs are masked at any depth, unclassified keys are masked, input secrets are scrubbed from text', () => {
  const app = makeApp();
  const { logs } = dispatch(app, app.init(), { action: 'bump', who: owner, input: { email: 'alice@example.com' } }, { now: 1, seq: 1 });
  const text = JSON.stringify(logs);
  assert.ok(!text.includes('alice@example.com'), text);
  assert.ok(!text.includes('deep@example.com'), text);
  assert.ok(!text.includes('t0ken'), text);
  assert.ok(!text.includes('"value"'), text);
  assert.ok(text.includes('hello [pii]'), text);
  assert.deepEqual(mask({ a: { b: ['x', 1] } }, { a: 'public' }), { a: { b: ['x', 1] } });
});

test('an effect may only use declared clouds, ops and fields', () => {
  assert.throws(() => dispatch(makeApp('body'), { n: 0 }, { action: 'bump', who: owner }, { now: 1, seq: 1 }), /field "body" is not declared/);
});

test('state must be plain JSON', () => {
  assert.equal(canonical({ b: 1, a: [true, null] }), '{"a":[true,null],"b":1}');
  assert.throws(() => canonical({ when: new Date(0) }), /Non-plain object/);
  assert.throws(() => canonical({ f: () => 1 }), /not JSON/);
  assert.throws(() => canonical({ n: Number.NaN }), /Non-finite/);
});

test('the policy matrix always includes the built-in attackers, all denied', () => {
  const matrix = policyMatrix(makeApp());
  assert.equal(matrix.cells.bump!.owner, 'allow');
  for (const attacker of ['!anonymous', '!other-tenant-owner', '!unverified-webhook']) {
    assert.notEqual(matrix.cells.bump![attacker], 'allow');
  }
});

// An action may hand back a value typed by an interface, in some branches only: TypeScript
// accepts it without a Step<S> annotation (this file is compiled by the build), and the
// kernel checks at run time that the value is plain data.
interface Row { readonly id: string; readonly seats: number }
interface Hall { rows: Row[] }
const find = defineAction<Hall>({
  name: 'row.find',
  about: 'find a row',
  run: (hall, input: { id: string; stamp?: boolean }) => {
    const row = hall.rows.find((candidate) => candidate.id === input.id);
    if (!row) return { state: hall, outcome: 'missing' };
    if (input.stamp) return { state: hall, outcome: 'found', output: { row, at: new Date(0) } };
    return { state: hall, outcome: 'found', output: row };
  },
});

test('output may be typed by an interface, and only plain data reaches the caller', () => {
  const app = defineApp<Hall>({ name: 'hall', tenant: 'acme', init: () => ({ rows: [{ id: 'r1', seats: 3 }] }), actions: [find], policy: () => ({ allow: true, reason: 'ok' }), personas: {}, clouds: [], laws: [] });
  const who: Principal = { kind: 'user', id: 'u1', tenant: 'acme' };
  const clock = { now: 0, seq: 0 };
  assert.deepEqual(dispatch(app, app.init(), { action: 'row.find', input: { id: 'r1' }, who }, clock).output, { id: 'r1', seats: 3 });
  assert.equal(dispatch(app, app.init(), { action: 'row.find', input: { id: 'r9' }, who }, clock).output, undefined);
  assert.throws(() => dispatch(app, app.init(), { action: 'row.find', input: { id: 'r1', stamp: true }, who }, clock), /not_json|Non-plain object at \$\.output\.at/);
});
