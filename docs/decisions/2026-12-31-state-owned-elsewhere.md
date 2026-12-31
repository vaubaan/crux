# State owned elsewhere: outside parts, environment changes, store seeding

Status: proposed, waiting for the operator's validation. No code yet.
Origin: fwd.timeslots beta feedback on Crux 0.2.0, items 3 and 4 (step 13 of the plan).

## The problem

An application migrated one flow at a time keeps, in its state, facts that other flows own and
that have not been migrated yet. In fwd.timeslots: the members of a pipeline, its drops, its
latest version. Crux assumes that the kernel owns the whole state, and two things break:

1. **No way for those facts to change in a simulation.** The only way in is an app action. The
   adopter wrote stand-in actions (`outside.member`, `outside.drop`, `outside.publish`) allowed for
   a system principal `outside`. They inflate the action list, the policy and the who-may-do-what
   matrix. Being in the pure zone, they also carry mutants: about 12 survivors per run are noise
   ("new behaviors no law covers" that nobody will ever cover).
2. **`checkStore` writes the whole state.** The production store rightly refuses to change parts
   owned by other flows. The adopter had to add a test-only seed hook in the store itself.

Nothing in Crux says that the app must *never* write those parts either: an action that changes a
member list owned elsewhere is a bug that only the production database would reveal.

## Proposal

### 1. The app declares its outside parts (spec zone)

```ts
defineApp<State>({
  ...,
  outside: {
    members: 'Members of the pipeline, owned by the access flow (client key).',
    drops: 'Drops, owned by the drop flow until it is migrated.',
  },
});
```

- A map from a **top-level key of the state** to one sentence saying who owns it. Top-level only
  in this first version: it covers fwd.timeslots, keeps the check exact, and a nested path can
  come later without breaking this form.
- It lives in `AppDef`, so in the spec zone: saying "this app never writes X" is a rule a human
  approves, like a law.
- Python: `define_app(..., outside={"members": "..."})`. Rust: `App { ..., outside: vec![("members", "...")] }`.
  In Rust this adds a field to `App`, which breaks every `App { ... }` literal: acceptable before
  1.0, and announced in the release note. The three kernels change together
  (`tests/polyglot.test.ts`).

**New built-in law `crux/outside-untouched`**, checked by the engine after every app step: an
action (command, reply, event, settle job) leaves every outside part exactly as it was
(`canonical(prev[part]) === canonical(state[part])`). It runs in the one engine, so it holds the
same way for the three languages. A mutant that makes an action write an outside part is caught by
it.

**Production runtime (optional, recommended):** the runtime checks the same thing before saving
and refuses the step with `CruxError('outside_part_changed')`. A store that projects these parts
would refuse anyway; this gives a clear error instead of a constraint violation.

### 2. The sim declares environment changes (sim zone)

```ts
defineSim({
  app, fakes, scenarios, settle,
  environment: (world) => [
    { label: 'member joins m3', part: 'members', value: { ...world.state.members, m3: { role: 'editor' } } },
    { label: 'drop d2 published', part: 'drops', value: publish(world.state.drops, 'd2') },
  ],
});
```

- A list of candidate changes. Each one is data: `label`, the outside `part`, and its new
  `value`. Data, not a function, so it crosses the boundary from Python and Rust as JSON. The
  sim computes the value in its own language.
- **How they are picked.** The engine adds them to the scenario candidates of a random step:
  same pool, same random pick. When `environment` is absent, the pool and the draws are exactly
  what they are today, so existing runs and their digests do not change.
- **Applying one.** The engine replaces that one part: `state = { ...state, [part]: value }`.
  A change may only name a declared outside part; anything else is a `bad_sim` error at load or
  at the first such step.
- **Not an action.** No guard, no policy entry, no row in the matrix, no `not-vacuous`
  requirement, no faults (nothing is delivered), and no mutants: the sim zone is never mutated.
  Environment changes are random steps only: they do not run while the system settles,
  otherwise it would never become quiet.
- **In the trace:** `env members: member joins m3`, so a failing run shows when the outside world
  moved.
- Python: `define_sim(..., environment=lambda world: [...])`. Rust: `Sim { ..., environment: fn(&World<S>) -> Vec<Change> }`
  (same breaking-literal note as `App`).

### 3. `checkStore` seeds the outside parts

```ts
await checkStore(sim, (seed) => storeFor(seed), {
  seedOutside: async (seed, parts) => {
    // Write what the other flows own, as they would: rows in their own tables.
    if (parts.members) await insertMembers(seed, parts.members);
  },
});
```

- Before writing a state, `checkStore` compares its outside parts with the previous state of
  the same run. It calls `seedOutside(seed, changed)` with only the parts that changed (all of
  them for the first state). Then it writes the state through `store.transact` and reads it
  back as today.
- The comparison still covers the **whole** state, outside parts included. The store projects
  them from the other flows' tables, and reading them back wrong is exactly the kind of bug
  this check exists to find.
- Without `seedOutside`, an app with outside parts makes `checkStore` report one issue per run
  ("outside parts need seedOutside"), instead of failing later with a confusing difference.
- **Ids that are global keys.** Unchanged contract: `makeStore(seed)` must give an empty store.
  The docs will say how: truncate the tables per run, or one schema per seed. `seedOutside`
  receives the seed for the same reason.

## What happens to fwd.timeslots' stand-ins

| Today | With this |
|---|---|
| `outside.member`, `outside.drop`, `outside.publish` actions in the pure zone | Deleted. Each becomes an `environment` candidate in `src/sim.ts` |
| A system principal `outside` and its policy entries | Deleted |
| About 12 surviving mutants in the stand-ins | Gone, since the sim zone is not mutated |
| A test-only seed hook in the production store | Replaced by `seedOutside` in the test |
| Nothing stops an action from writing members | `crux/outside-untouched` catches it in simulation, and the runtime refuses it in production |

Moving to this edits the simulation and removes actions, so `crux pr` sends it to a human (the
policy matrix changes). Removing the stand-ins also removes their surviving mutants, so the score
should rise. Coverage can still drop, since the stand-ins' own statements were always run. With
an edited simulation and no action added, the rule of step 11 then blocks. See question 4.

## Relation to World.prev and World.history

- An environment step is a step: it sets `world.prev` (the state before the change) and appears
  in `world.history` as `{ action: 'env:<label>', who: { kind: 'system', id: 'crux:environment' }, input: { part }, outcome: 'changed', denied: false, changed: true }`.
  Laws can tell it apart by `who.id`.
- "Never changes" laws keep working: they compare `prev` and `state`. When the outside world may
  change the fact they talk about, they skip steps whose `last.who.id` is `crux:environment`, or
  better, talk only about parts the app owns.
- Cross-flow laws become possible inside one key. Example: "a member removed by the access flow
  can no longer act on the pipeline". `history` shows the environment step that removed the
  member, and later actions by that member must be denied.
- `crux/outside-untouched` is itself a `prev`/`state` law, the one the engine runs for you.

## Not in this proposal

- **Laws across two keys** (two stores). The key stays the consistency boundary. Several apps in
  one config is step 16 of the plan.
- **Nested paths** in `outside` (`drops.*.latestVersion`). Possible later, as an extension of the
  same map.
- **Weights** for environment candidates against scenarios. Today a sim can repeat a candidate to
  make it likelier. A weight field can come if adopters need it.

## Questions for the operator

1. Should the outside parts live in `AppDef`, as proposed (spec zone, human approval), or in
   `SimDef`? The trade-off: `AppDef` makes the "never written" rule approved and enforceable in
   production. `SimDef` avoids touching the Rust `App` literal.
2. Should the production runtime refuse a step that writes an outside part, as recommended, or
   is the simulation law enough?
3. Breaking the Rust `App` and `Sim` literals before 1.0: acceptable, or should Rust get a
   constructor with defaults first?
4. The step 11 rule sends a drop with an edited simulation to a human only when actions are
   added. Should replacing actions by environment changes (actions removed, `environment`
   added) count the same way? Or should the adopter move in two PRs, the environment first and
   the removal second?
