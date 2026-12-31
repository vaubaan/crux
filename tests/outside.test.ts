/**
 * Parts of the state owned elsewhere: `AppDef.outside`, the sim's `environment`, the
 * `crux/outside-untouched` law, the runtime refusal and `checkStore`'s `prepare`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkStore, createRuntime, CruxError, defineAction, defineApp, defineLaw, defineSim, memoryStore, runSim, type Principal, type World } from '../src/index.js';
import type { Change } from '../src/index.js';

interface Pipeline {
  members: Record<string, string>;
  uploads: Record<string, string>;
}

const people = ['alice', 'bob', 'carol'];
const user = (id: string): Principal => ({ kind: 'user', id, tenant: 'acme' });

function pipeline(opts: { writesMembers?: boolean; environment?: (world: World<Pipeline>) => Change[] } = {}) {
  const app = defineApp<Pipeline>({
    name: 'pipeline',
    tenant: 'acme',
    init: () => ({ members: { alice: 'alice@example.com' }, uploads: {} }),
    policy: () => ({ allow: true, reason: 'ok' }),
    personas: Object.fromEntries(people.map((id) => [id, user(id)])),
    clouds: [],
    outside: { members: 'Members of the pipeline, owned by the access flow until it is migrated.' },
    laws: [
      defineLaw<Pipeline>({
        id: 'uploader-is-member',
        statement: 'An upload is recorded only for a member, at the moment of the upload.',
        when: 'always',
        check: ({ last, state }) =>
          last?.action !== 'upload' || last.outcome !== 'uploaded' || last.who.id in state.members || `${last.who.id} uploaded without being a member`,
      }),
    ],
    actions: [
      defineAction<Pipeline>({
        name: 'upload',
        about: 'A member uploads a file.',
        run: (state, input: { file: string }, ctx) => {
          if (!(ctx.who.id in state.members)) {
            if (!opts.writesMembers) return { state, outcome: 'not_a_member' };
            state.members[ctx.who.id] = `${ctx.who.id}@example.com`;
          }
          state.uploads[input.file] = ctx.who.id;
          return { state, outcome: 'uploaded' };
        },
      }),
    ],
  });
  const membership = (world: World<Pipeline>): Change[] => [
    ...people.filter((id) => !(id in world.state.members)).map((id) => ({ label: `${id} joins`, part: 'members', value: { ...world.state.members, [id]: `${id}@example.com` } })),
    ...people.filter((id) => id in world.state.members).map((id) => ({ label: `${id} leaves`, part: 'members', value: Object.fromEntries(Object.entries(world.state.members).filter(([key]) => key !== id)) })),
  ];
  return defineSim({
    app,
    fakes: {},
    scenarios: (world) => people.map((id) => ({ label: `${id} uploads`, action: 'upload', input: { file: `f${Object.keys(world.state.uploads).length}` }, as: user(id) })),
    environment: opts.environment ?? membership,
  });
}

const run = { seeds: 20, steps: 30, faultRate: 0 };

test('the environment changes an outside part between actions, as a step laws see', () => {
  const sim = pipeline();
  const result = runSim(sim, run);
  assert.deepEqual(result.failures, []);
  assert.ok(result.environment.members! > 20, 'membership changed in the runs');
  const steps = Object.values(result.traces).flatMap((trace) => trace.steps);
  assert.ok(steps.includes('env members: carol joins -> changed'), steps.slice(0, 6).join('\n'));
  assert.equal(result.actions['env:carol joins'], undefined, 'not an action: no row, no count');

  let seen: World<Pipeline> | undefined;
  const watched = { ...sim, app: { ...sim.app, laws: [...sim.app.laws, defineLaw<Pipeline>({ id: 'watch', statement: 'watch', when: 'always', check: (world) => {
    if (!seen && world.last?.action.startsWith('env:')) seen = { ...world, history: [...world.history] };
    return true;
  } })] } };
  runSim(watched, run);
  assert.ok(seen, 'an environment step reached the laws');
  assert.deepEqual(seen.last, { action: seen.last!.action, input: { part: 'members' }, who: { kind: 'system', id: 'crux:environment' }, tenant: 'acme', outcome: 'changed', denied: false, changed: true });
  assert.equal(seen.history.at(-1), seen.last);
  assert.notDeepEqual(seen.prev!.members, seen.state.members, 'prev is the state before the change');
  assert.deepEqual(seen.prev!.uploads, seen.state.uploads, 'only the named part changes');
});

test('an action that writes an outside part breaks crux/outside-untouched', () => {
  const result = runSim(pipeline({ writesMembers: true }), run);
  const failure = result.failures[0]!;
  assert.equal(failure.law, 'crux/outside-untouched');
  assert.match(failure.reason, /^upload changed "members", a part owned elsewhere \(Members of the pipeline/);
});

test('a change that would change nothing is never drawn, and without changes the draws are those of a sim without environment', () => {
  const still = pipeline({ environment: (world) => [{ label: 'same', part: 'members', value: { ...world.state.members } }] });
  const none = { ...still, environment: undefined };
  const a = runSim(still, run);
  const b = runSim(none, run);
  assert.deepEqual(a.environment, {});
  assert.equal(a.stepsRun, b.stepsRun);
  assert.deepEqual(a.traces, b.traces);
});

test('a change may only name an outside part, and an environment needs outside parts', () => {
  const stray = runSim(pipeline({ environment: () => [{ label: 'stray', part: 'uploads', value: {} }] }), { ...run, seeds: 1 });
  assert.equal(stray.failures[0]!.law, 'crux/no-crash');
  assert.match(stray.failures[0]!.reason, /bad_sim|"uploads", which is not an outside part/);
  const sim = pipeline();
  const { outside: _dropped, ...owned } = sim.app;
  assert.throws(() => defineSim({ ...sim, app: owned }), (error: unknown) => error instanceof CruxError && error.code === 'bad_sim');
  assert.throws(() => defineApp({ ...owned, outside: { members: ' ' } }), (error: unknown) => error instanceof CruxError && error.code === 'bad_app');
});

test('the runtime refuses a step that changes an outside part, and saves nothing', async () => {
  const store = memoryStore<Pipeline>();
  const honest = createRuntime(pipeline().app, { adapters: {}, store });
  assert.equal((await honest.dispatch({ action: 'upload', input: { file: 'a' }, who: user('alice') })).outcome, 'uploaded');
  const buggy = createRuntime(pipeline({ writesMembers: true }).app, { adapters: {}, store });
  await assert.rejects(buggy.dispatch({ action: 'upload', input: { file: 'b' }, who: user('bob') }), (error: unknown) => error instanceof CruxError && error.code === 'outside_part_changed' && /"members"/.test(error.message));
  assert.deepEqual(store.peek(), { members: { alice: 'alice@example.com' }, uploads: { a: 'alice' } });
});

test('checkStore: prepare gets the state about to be written and the outside parts that changed, before each write', async () => {
  const sim = pipeline();
  const without = await checkStore(sim, () => memoryStore<Pipeline>(), { seeds: 2 });
  assert.equal(without.issues.length, 2, 'one issue per run');
  assert.match(without.issues[0]!.read, /outside parts need prepare: members/);

  const order: string[] = [];
  const calls: { seed: number; step: number; outside: Record<string, unknown>; state: Pipeline }[] = [];
  const store = (seed: number) => {
    const inner = memoryStore<Pipeline>();
    return {
      transact: ((step) => inner.transact((saved) => {
        const out = step(saved);
        if (out.save) order.push(`write ${seed}:${canonicalState(out.save.state)}`);
        return out;
      })) as typeof inner.transact,
    };
  };
  const result = await checkStore(sim, store, {
    seeds: 3,
    prepare: async (context) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      calls.push(context);
      order.push(`prepare ${context.seed}:${canonicalState(context.state)}`);
    },
  });
  assert.deepEqual(result.issues, []);
  assert.equal(calls.length, result.states);
  for (let i = 0; i < order.length; i += 2) {
    assert.equal(order[i]!.replace('prepare', 'write'), order[i + 1], 'each prepare is awaited right before the write of the same state');
  }
  const first = calls.find((call) => call.step === 1)!;
  assert.deepEqual(first.outside, { members: first.state.members }, 'all outside parts for the first state');
  const later = calls.filter((call) => call.step > 1);
  assert.ok(later.some((call) => Object.keys(call.outside).length === 0), 'nothing when the part did not change');
  assert.ok(later.some((call) => 'members' in call.outside), 'the new value when it changed');
});

const canonicalState = (state: Pipeline): string => JSON.stringify(state);
