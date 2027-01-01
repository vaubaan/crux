# 2 · Adopting Crux in an existing repository

[Home](../../README.md) · [1 Tour](./1-start.md) · **2 Adopt** · [3 Concepts](./3-concepts.md) · [4 Reference](./4-reference.md) · [5 Trust](./5-trust.md) · [Français](../fr/2-adopt.md)

You do not convert a codebase. You move one flow at a time, and each step pays for itself.

![Adopting Crux in five steps](../assets/en/06-adoption.svg)

## Step 1 — Try the example (10 minutes)

Do the [tour](./1-start.md). The goal is to have seen a law, a question and a verdict before touching your own code.

## Step 2 — Write the laws of one flow (half a day, a person)

Pick the flow where a mistake costs the most: payments, permissions, data deletion. Write what must hold as plain sentences before writing any check:

> A buyer is never charged twice for the same ticket.
> Once things calm down, a ticket is confirmed exactly when its charge is paid.

Five to ten sentences are enough to start. This is the only step that cannot be delegated: these sentences are what a human will approve from now on.

<details>
<summary><strong>How to find good laws</strong></summary>

- **Money and stock**: what must add up once everything has settled?
- **Permissions**: who must never be able to change something? Use `world.last` to state it.
- **Answers**: when the system says "sold out" or "done", what must be true?
- **Erasure and privacy**: after a deletion request, where must the data be absent?
- **What never changes**: what is final once reached (an acceptance, a refund, a recorded run)? Compare `world.prev`, the state before the step, with `world.state`. To compare an answer with what an earlier command declared, look it up in `world.history`, every command of the run.
- **Liveness**: what may never stay "pending" forever?

Prefer `settled` laws for totals and `always` laws for things that must not be false even for a moment.

</details>

## Step 3 — Move that flow into actions (one to three days, agents)

Create the layout next to your existing code. Nothing else has to move.

```text
crux.config.json
src/
  app.ts            wiring               (spec)
  policy.ts         who may do what      (spec)
  laws/             your sentences       (spec)
  actions/          the flow's logic     (pure)
  domain/           state and helpers    (pure)
  clouds/<name>/
    contract.ts     operations, fields   (spec)
    fake.ts         in-memory model      (sim)
    adapter.ts      the real call        (edge)
  sim.ts            scenarios            (sim)
```

The layout is the same with `.py` or `.rs` files. The language is read from the extension of the `sim` entry in `crux.config.json`. In Rust, `src/lib.rs` and the `mod.rs` files of `clouds/` are spec files too, and the laws usually sit in one file, `src/laws.rs`.

Give the agent the laws and this instruction: *make `npx crux check` green without editing anything in the spec zone*. The loop is fast, a few seconds per run on the example, so the agent can iterate on its own.

Three things usually surface during this step:

1. **Lost and failed replies.** The engine drops answers from providers and makes them answer errors. Code without a retry path fails the settled laws at once.
2. **Hidden inputs.** A `Date.now()` or an environment read is reported with file and line. Replace it with `ctx.now`, or pass the value in the action input.
3. **Questions.** `npx crux questions` lists behavior no law covers. Bring those to the person who wrote the laws.

Your existing code calls the new flow through the production runtime, and only through it:

```ts
import { createRuntime } from '@vaubaan/crux';
const runtime = createRuntime(app, { adapters, store });
await runtime.dispatch({ action: 'ticket.reserve', input, who });
```

**Edge functions, Deno, browsers.** `@vaubaan/crux` also carries the simulation engine, which needs Node. Production code that is bundled for another platform imports `@vaubaan/crux/runtime` instead: the kernel, the runtime, `defineApp`, `defineAction`, `defineCloud`, `defineLaw` and the types, with no Node module (it bundles with esbuild `platform: "neutral"`). Import it in every file the bundle reaches, the app, its actions, laws and contracts included. Only `src/sim.*` and the fakes need `@vaubaan/crux`. In the simulation both names give the same code.

<details>
<summary><strong>The same call in Python and in Rust</strong></summary>

```python
from crux import create_runtime
runtime = create_runtime(app, adapters={"payments": payments_adapter(url, key)}, store=store)
runtime.dispatch({"action": "ticket.reserve", "input": input, "who": who})
```

```rust
use crux::{create_runtime, Command};
let mut runtime = create_runtime(app(), vec![("payments", payments)], store, Box::new(now));
runtime.dispatch(command)?;   // a crux::Command: action, input, who, tenant
```

Each language has its own kernel and runtime, installed with its own package manager. The verifier is the same command for all three.

</details>

<details>
<summary><strong>A store for production</strong></summary>

The starter uses a store in memory. A real one implements a single function, `transact`: read what is saved, let the runtime compute the next value, write it, all in one transaction that excludes other writers. What is saved is one JSON value: the state, the effects still waiting for an answer, and the command counter.

```ts
// One store per unit of state. Here: one row per drop, locked for the duration of a step.
const storeFor = (sql: Sql, dropId: string): Store<State> => ({
  transact: (step) =>
    sql.begin(async (tx) => {
      const [row] = await tx`select saved from crux_state where id = ${dropId} for update`;
      const { save, value } = step(row?.saved);
      if (save) await tx`insert into crux_state (id, saved) values (${dropId}, ${tx.json(save)})
                         on conflict (id) do update set saved = excluded.saved`;
      return value;
    }),
});

const runtime = createRuntime(app, { adapters, store: storeFor(sql, dropId), timeouts: { compute: 120_000 } });
await runtime.recover();                 // deliver what an earlier process left pending
await runtime.dispatch({ action: 'drop.accept', input, who });
```

This is a sketch for PostgreSQL, not code the test suite runs. What the runtime guarantees on top of such a store is tested:

- **One store holds one state**: one tenant, one order, one drop. A runtime is cheap, so create one per request, bound to the key you are working on.
- **Nothing is lost in a crash.** An effect is saved with the state that decided it, and removed in the same transaction that applies its reply. `recover()` delivers again whatever a dead process left behind: call it when a process starts, and on a schedule if your processes are short-lived functions.
- **Finding what is pending.** With one store per key, `recover()` only sees its own key. A scheduled task needs the list of keys that still have effects waiting, and that is a question for your database, not for the store interface: `select id from crux_state where jsonb_array_length(saved->'outbox') > 0`, with a partial index on the same condition. Run `recover()` on a runtime for each key it returns.
- **Delivery is at least once.** After a crash an adapter may be called twice with the same effect: use `effect.key` as the idempotency key of the provider.
- **An effect without `reply` can be lost.** Nothing would receive its failure, so it leaves the pending list once its adapter has been called, even when the call failed or timed out. The simulation loses such effects too: a law that needs one delivered fails there. The runtime passes the loss to `log` as `{ event: 'effect_lost', cloud, op, key, status }`, without the error text, which is not masked. The key is in the log as it is, unmasked: a key should hold no secret and no personal data. When the effect has to happen, give it a reply action and a reconciler in `settle` that asks for it again.
- **`ctx.seq` continues** from the saved counter, in any process.
- **Several processes may write**, provided the store's transaction is exclusive (`for update` above). The adapter call happens outside any transaction, so a slow provider does not hold a lock.
- **Timeouts.** An adapter that takes more than 10 seconds is answered `timeout`. Set `timeoutMs`, or `timeouts` per cloud for a provider that is slow by nature. In Python and Rust, adapters carry their own timeouts.
- **Choosing the key.** The store key is your consistency boundary. One state must hold everything an action reads and writes in one go, and everything a single law mentions: the simulation sees one state, and a law says nothing across two keys. Take the smallest unit that contains your invariants. Too wide a key costs contention (one writer at a time) and a heavy state. Between two keys there is only an effect whose adapter calls the other runtime: eventual consistency, no shared law.
- **Keep large content out of the state.** The state is loaded, copied and compared on every command and every simulated step. Store references (hashes, numbers, sizes) and leave the content to adapters; in fakes, a small stand-in per hash is enough.
- **A state projected from your tables.** `saved` does not have to be a blob: you may rebuild it from a relational schema and write the result back, provided the lock, the read and the write are in one transaction, and reading after writing gives back exactly the state the kernel decided. Test that round trip on states taken from the simulation. This projection is edge code: Crux does not verify it. A SQL constraint that rejects a write is a bug to fix (a law is missing, or the projection drifts), not a normal case.
- **Check your store.** `checkStore(sim, makeStore)` takes the states a simulation really goes through, writes each one to your store, reads it back and compares. Run it in your own tests, against the real database, with an empty store per run: `const { issues } = await checkStore(sim, (seed) => storeFor(sql, `test-${seed}`))`. Each mismatch names the path at fault (`state.tickets.t1.price`), and a SQL constraint that refuses a write shows up there too. An app with [outside parts](#outside) also passes `prepare`. Available in TypeScript.

</details>

<a id="outside"></a>
<details>
<summary><strong>Facts another flow still owns</strong></summary>

When you migrate one flow at a time, its state may hold facts that a flow not yet migrated owns: the members of a team, reloaded from the access tables at each transaction. Declare those top-level keys under `outside` in the app, with one sentence saying who owns each:

```ts
defineApp<State>({
  ...,
  outside: { members: 'Members of the pipeline, owned by the access flow until it is migrated.' },
});
```

- **No action may change them.** The simulation checks it after every step (built-in law `crux/outside-untouched`), and the runtime refuses such a step with `CruxError('outside_part_changed')` and saves nothing of it. The runtime compares the state an action received with the state it returned, never the saved state with the next load: the store reloads these parts at every transaction, and they may change in between.
- **The sim makes them change.** `environment` returns candidate changes, as data: a `label`, the outside `part`, and its new `value`. The engine draws them with the scenarios, in the same pool, and skips those that would change nothing. An environment change is not an action: no policy, no row in the matrix, no fault, no mutant. It never runs while the system settles. It shows in the trace as `env members: carol leaves`, and in `world.history` as the action `env:<label>` of the principal `system:crux:environment`. Without `environment`, runs are exactly what they were.

```ts
const people = ['alice', 'bob', 'carol'];   // fixed ids, the ones your store accepts
defineSim({
  app, fakes, scenarios, settle,
  environment: (world) => [
    ...people.filter((id) => !(id in world.state.members)).map((id) => ({ label: `${id} joins`, part: 'members', value: { ...world.state.members, [id]: emailOf(id) } })),
    ...people.filter((id) => id in world.state.members).map((id) => ({ label: `${id} leaves`, part: 'members', value: without(world.state.members, id) })),
  ],
});
```

- **Values come from your sim.** Crux never makes one up: choose them among declared personas, with ids your store accepts. A value the store refuses shows up in `checkStore`, at that step.
- **A law about a fact that can now change** checks it at the step that matters. "The uploader is a member" becomes: at the step that records the upload (`world.last.action === 'upload'`), the author is in `world.state.members`. A later removal does not make it false. Crux does not exempt environment steps from laws: that would hide an action that trusts a membership that is gone. Rewrite such laws in the pull request that adds the environment: the base runs its own laws without one.
- **`checkStore` needs `prepare`.** Your store reads these parts from the other flow's tables, so the test writes them there first:

  ```ts
  await checkStore(sim, (seed) => storeFor(seed), {
    prepare: async ({ seed, step, state, outside }) => {
      if (outside.members) await writeMembers(seed, outside.members);   // the parts that changed; all of them for the first state
      await writeStagingRows(seed, state);                               // rows that are not in the state at all
    },
  });
  ```

  `state` is exactly the state the next `transact` writes, and each `prepare` is awaited before that `transact`, with no other write in between. The comparison still covers the whole state, outside parts included: reading them back wrong is a bug too. Without `prepare`, an app with outside parts gets one issue per run. When ids are global keys, give each run an empty store: truncate the tables per run, or use one schema per seed.
- **`outside` is a migration tool.** A part leaves it the day the app keeps its own copy. Its changes then arrive the way Crux models the outside world: an event from a fake cloud, handled by a reply action that is mutated like any other. That pull request removes the `outside` entry and the environment candidates, adds the fake and the action, and goes to a human, as a change of ownership should.

Python: `define_app(..., outside={"members": "..."})`, and `define_sim(..., environment=...)` whose function returns `change("carol joins", "members", {...})` items. Rust: `App { ..., outside: vec![("members", "...")] }` and `Sim { ..., environment }`, a `fn(&World<S>) -> Vec<Change>` built with `Change::new(label, part, value)`. When the app owns its whole state, write `outside: vec![]` and `environment: |_| vec![]`.

</details>

The `contained` gate holds you to this. A file in the edge zone, or in no zone, that imports an action, a domain helper or a fake fails the check:

```text
  FAIL contained      code outside the container reaches the logic without going through the app: src/surface/http.ts imports src/actions/reserve.ts (pure)
```

The same line prints where your source lines live. Early in a migration the verified share is small and the edge share is large; watching the first one grow is how you know the migration is real.

<details>
<summary><strong>If your layout is different</strong></summary>

Zones are lists of globs in `crux.config.json`. Map them to what you have:

```json
{
  "version": 1,
  "sim": "packages/billing/crux/sim.ts",
  "zones": {
    "spec": ["packages/billing/crux/laws/**", "packages/billing/crux/policy.ts", "packages/billing/crux/app.ts"],
    "pure": ["packages/billing/crux/logic/**"],
    "edge": ["packages/billing/src/**"]
  }
}
```

Zones you do not list keep their defaults. Run `npx crux zone <file>` to check where a file lands.

</details>

<details id="apps">
<summary><strong>Several apps in one project</strong></summary>

One app is one key and one state. When a project has several, with their own keys, and they share domain types and helpers, list them under `apps` instead of `sim`:

```json
{
  "version": 1,
  "apps": [
    { "name": "pipeline", "sim": "src/pipeline/sim.ts" },
    { "name": "access", "sim": "src/access/sim.ts" }
  ],
  "zones": {
    "spec": ["src/*/app.ts", "src/*/policy.ts", "src/*/laws/**"],
    "sim": ["src/*/sim.ts"],
    "pure": ["src/*/actions/**", "src/domain/**"]
  }
}
```

- `name` is the `name` of the app the simulation loads. A config that points at the wrong simulation does not load.
- Each app runs in a sandbox of its own, with the same seeds. `loads`, `laws`, `pure`, `deterministic` and `not-vacuous` are passed by each app, and a gate that fails names the app (here a `waitlist` app added to the starter project, with a bug):

  ```text
    FAIL laws           [waitlist] 74 of 150 runs broke a law. First: [waitlist-bounded] 3 buyers wait for 2 seats (seed 2, step 9)
  ```
- `coverage` and `score` are judged once, over all the apps. A pure statement ran when one app ran it, and a file only one app loads is not "never loaded" for the others. A defect in shared code is one defect: caught when one app's laws catch it.
- `crux pr` compares each app with the base app of the same name: behavior, and who may do what. The first difference names the app:

  ```text
    - Behavior changed in waitlist (seed 1, step 1): "user:sam leave b2 -> not_waiting" became "user:sam leave b2 -> absent".
  ```
- Zones, settings, gates, the sandbox and `accept` are the project's: a file has one zone, whichever app uses it.
- The apps are in one language. In Python the simulations sit in one folder, the import root (`src/pipeline_sim.py`, `src/access_sim.py`). In Rust one crate exports them all: `crux::export!(crate::pipeline::sim::sim, crate::access::sim::sim);`.
- Each app costs its own runs and its own defects: two apps take about twice as long, and `mutation.budgetMs` is per app.
- The zones are read from the base, like every rule: classify a new app's files in one change, and list the app in `apps` in the next. Both changes go to a human.

With one app, nothing changes: `sim` alone, or `apps` with one entry, gives the same check, the same report and the same evidence. A law still sees one state: laws across two apps do not exist.

</details>

## Step 4 — Run `crux pr` in CI, report only (one hour)

Copy `.github/workflows/crux.yml` from the starter project of your language and remove the `merge` job for now. Each pull request then gets a verdict and a report as a build artifact. Read them next to your usual reviews for a week or two and see whether you agree.

Two details of that workflow matter:

- The verifying job has `contents: read` and no secrets.
- Crux is installed from the **base** branch's lockfile (TypeScript) or at a version pinned in the workflow file (Python, Rust), with install scripts disabled, so a pull request cannot replace its own judge.
- In Rust, building runs the build scripts and macros of your dependencies before the sandbox starts. `Cargo.toml`, `Cargo.lock` and `build.rs` are control files for that reason: changing them needs a human.

<details>
<summary><strong>What to run, and when</strong></summary>

- **On every pull request: `crux pr`.** A pull request that only touches docs, front-end code or adapters costs almost nothing: the simulation is not run again. For the others, the base result is computed once per commit and then read from the cache; in CI, keep the `CRUX_CACHE` folder between jobs, restoring only caches written from the base branch.
- **If mutation becomes too slow on pull requests: `crux pr --no-mutation`.** The price is precise: without mutation the score is not measured on that pull request, so weakened laws are not seen there. Make up for it with a scheduled complete run on the main branch.
- **Nightly or weekly, on the main branch: `crux check --seeds 1000`.** Complete mutation and many more seeds than on pull requests. This is where rare sequences come out.
- Limiting mutation to the functions that changed does not exist yet.
- The starter workflow installs Crux outside the project, in `/tmp`, from the base branch: this is deliberate, a pull request must not be able to replace its judge. Locally, install it as a development dependency of the project; both layouts are tested at each release.

</details>

## Step 5 — Turn on auto-merge (one hour)

1. Add `CODEOWNERS` entries for the spec and control zones (the starter has an example).
2. In branch protection, require the `verify` check and code-owner review.
3. Restore the `merge` job. It runs only when the verdict is `auto`, in a separate job that never checks out the change.

From then on a behavior-preserving change to verified code merges without anyone reading it, and everything else arrives with a one-page report.

## Telling your agents

The starter project includes an `AGENTS.md`. The three sentences that matter:

- Run `npx crux check` before opening a pull request; it must be green.
- `npx crux zone <file>` tells you what a change to a file requires.
- Never edit a spec file to make a check pass. Say what is in your way instead.
