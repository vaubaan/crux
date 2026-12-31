# State owned elsewhere: outside parts, environment changes, store seeding

Status: accepted. Revised after fwd.timeslots' review, agreed by fwd.timeslots, validated by the
operator with its five recommendations (point 1056). Implemented in the three kernels: see
"Implementation" at the end.
Origin: fwd.timeslots beta feedback on Crux 0.2.0, items 3 and 4 (step 13 of the plan).

## The problem

An application migrated one flow at a time keeps, in its state, facts that other flows own and
that have not been migrated yet. In fwd.timeslots, the state is flat (`members`, `version`,
`versions`, `drops`, `uploads`, `abandoned`, `pending`, `runs`, `accepted`, `journal`,
`retired`). Today only `members` is owned elsewhere: `state.members[userId] = email`, reloaded
from `timeslots.members` on each transaction. Crux assumes that the kernel owns the whole
state, and two things break:

1. **No way for those facts to change in a simulation.** The only way in is an app action. The
   adopter wrote stand-in actions allowed for a system principal `outside`. Only
   `outside.member` is left (`outside.drop` and `outside.publish` are already gone). The
   stand-in inflates the action list, the policy and the who-may-do-what matrix. Being in the
   pure zone, it also carries mutants that survive as noise ("new behaviors no law covers" that
   nobody will ever cover).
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
    members: 'Members of the pipeline, owned by the access flow until it is migrated.',
  },
});
```

- A map from a **top-level key of the state** to one sentence saying who owns it. Top-level only
  in this first version: it covers fwd.timeslots (their state is flat), keeps the check exact, and
  a nested path can come later without breaking this form.
- It lives in `AppDef`, so in the spec zone: saying "this app never writes X" is a rule a human
  approves, like a law. fwd.timeslots agrees: `outside` in the app, `environment` in the sim.
- Python: `define_app(..., outside={"members": "..."})`. Rust: `App { ..., outside: vec![("members", "...")] }`.
  In Rust this adds a field to `App`, which breaks every `App { ... }` literal: acceptable before
  1.0, and announced in the release note. The three kernels change together
  (`tests/polyglot.test.ts`).

**New built-in law `crux/outside-untouched`**, checked by the engine after every app step: an
action (command, reply, event, settle job) leaves every outside part exactly as it was
(`canonical(prev[part]) === canonical(state[part])`). It runs in the one engine, so it holds the
same way for the three languages. A mutant that makes an action write an outside part is caught by
it.

**Production runtime (optional, recommended):** inside one dispatch, the runtime compares the
state the action received with the state it returned, and refuses the step with
`CruxError('outside_part_changed')` when an outside part differs. It never compares the saved
state with the next load: `members` legitimately changes between two transactions, when the
store reloads it. A store that projects these parts would refuse the write anyway; this gives a
clear error instead of a constraint violation.

### 2. The sim declares environment changes (sim zone)

```ts
const people = [personas.alice, personas.bob, personas.carol]; // fixed ids, declared once

defineSim({
  app, fakes, scenarios, settle,
  environment: (world) => [
    ...people.filter((p) => !(p.id in world.state.members))
      .map((p) => ({ label: `${p.id} joins`, part: 'members', value: { ...world.state.members, [p.id]: emailOf(p) } })),
    ...people.filter((p) => p.id in world.state.members)
      .map((p) => ({ label: `${p.id} leaves`, part: 'members', value: without(world.state.members, p.id) })),
  ],
});
```

- A list of candidate changes. Each one is data: `label`, the outside `part`, and its new
  `value`. Data, not a function, so it crosses the boundary from Python and Rust as JSON. The
  sim computes the value in its own language.
- **How they are picked.** The engine adds them to the scenario candidates of a random step:
  same pool, same random pick. When `environment` is absent, the pool and the draws are exactly
  what they are today, so existing runs and their digests do not change.
- **No-op changes are never picked.** Before the pick, the engine drops every candidate whose
  value equals the current part. A duplicate add is not a step, and is not counted.
- **Applying one.** The engine replaces that one part: `state = { ...state, [part]: value }`.
  A change may only name a declared outside part; anything else is a `bad_sim` error at load or
  at the first such step.
- **Not an action.** No guard, no policy entry, no row in the matrix, no `not-vacuous`
  requirement, no faults (nothing is delivered), and no mutants: the sim zone is never mutated.
  Environment changes are random steps only: they do not run while the system settles,
  otherwise it would never become quiet.
- **In the trace:** `env members: carol leaves`, so a failing run shows when the outside world
  moved.
- Python: `define_sim(..., environment=lambda world: [...])`. Rust: `Sim { ..., environment: fn(&World<S>) -> Vec<Change> }`
  (same breaking-literal note as `App`).

### 3. `checkStore` prepares the database before each write

The first version proposed `seedOutside(seed, changedParts)`. fwd.timeslots showed that it cannot
replace their hook: they also write staging rows that are not in the state at all
(`drop_manifests`, `version_programs`, `run_results`). It is now one general hook:

```ts
await checkStore(sim, (seed) => storeFor(seed), {
  prepare: async ({ seed, step, state, outside }) => {
    // outside: the outside parts that changed since the previous state, with their values
    // (all of them for the first state). state: the whole state about to be written.
    if (outside.members) await writeMembers(seed, outside.members);
    await writeStagingRows(seed, state); // drop_manifests, version_programs, run_results
  },
});
```

**The contract of `prepare`.** Crux guarantees both, and the docs will state them:

1. `state` is the post-step state that the next `transact` writes, exactly that value.
2. Each `prepare` is awaited before that `transact`, and `checkStore` makes no other write in
   between.

- Then `checkStore` writes the state through `store.transact` and reads it back as today. The
  comparison still covers the **whole** state, outside parts included: the store projects them
  from the other flows' tables, and reading them back wrong is exactly the kind of bug this check
  exists to find.
- `prepare` runs outside the store's transaction, and its writes are committed when the store
  loads. That is enough: fwd.timeslots needed its seed hook in the store only to see the state
  about to be saved, and to have the pipeline row exist before the lock. Both conditions above
  give that. They will drop the `seed` option from their production store.
- Without `prepare`, an app with outside parts makes `checkStore` report one issue per run
  ("outside parts need prepare"), instead of failing later with a confusing difference.
- **Ids that are global keys.** Unchanged contract: `makeStore(seed)` must give an empty store.
  The docs will say how: truncate the tables per run, or one schema per seed. `prepare`
  receives the seed for the same reason.

## What happens to fwd.timeslots' stand-in

| Today | With this |
|---|---|
| The `outside.member` action in the pure zone | Deleted. It becomes `environment` candidates in the sim, chosen among the declared personas |
| The system principal `outside` and its policy entries | Deleted |
| The surviving mutants of the stand-in | Gone, since the sim zone is not mutated |
| A test-only seed hook in the production store | Replaced by `prepare` in the test |
| Nothing stops an action from writing members | `crux/outside-untouched` catches it in simulation, and the runtime refuses it in production |

## The review by fwd.timeslots, and what we recommend

### (c) One PR, without penalizing removed code

fwd.timeslots wants to make the move in one PR. With the step 11 rule, it would be blocked:
the simulation is edited, no action is added, and the coverage ratio drops, because the deleted
stand-in was code that always ran.

**Recommendation: judge the coverage ratchet on what exists on both sides.** `crux pr` already
computes `coverage.lost`: statements that ran on the base, still exist on the head, and no longer
run. Deleted statements are not in it. The rule becomes:

- coverage weakens when `lost` is not empty, or when changed lines did not run (`diffCoverage`),
  and no longer when the ratio drops;
- the score weakens when a mutant whose fingerprint exists on both sides was caught on the base
  and is not caught on the head (a new question on code that was there), and no longer when the
  ratio drops because caught mutants were deleted along with their code.

This keeps what the step 11 rule protects: a sim edit that stops exercising code still in place
still blocks. Deleting code alone never blocks. Their PR is then routed by the zones: the matrix
changes (actions and policy branches removed) and `outside` is a spec change, so it goes to a
**human**. Their alternative, "always human when a PR deletes actions", is already what the
matrix rule gives once the block is gone. The ratio stays in the evidence, for information.

This also changes `crux pr` for every adopter, not just this case. It could ship with step 13 or
as its own step.

### (d)1 Staging rows

Answered in section 3: one `prepare` hook with the whole state and the changed outside parts,
in place of `seedOutside`. fwd.timeslots confirmed that it does not need to run inside the
store's transaction, given the two conditions of its contract.

### (d)2 Removing a member breaks laws written for a world where members never leave

`runs-are-permanent` and `uploader-is-known` check that an author is a member *now*. Once members
can leave, those laws are false about the world, not about the code. **Recommendation: no
exemption in Crux.** In a single PR the problem does not arise:

- the base runs the base's code and simulation: no environment, the old laws hold;
- the head runs the head's laws, rewritten in the same PR, with the head's simulation.

The old laws never meet an environment removal. The rewrite does not even need `history`: an
`always` law runs after every step, so "the uploader is a member" can be checked at the step
that records the upload (`last.action === 'upload'` and the author is in `state.members` at that
moment). Later removals do not matter. If they would rather split the move, the first PR can
generate only additions, and the second adds removals together with the rewritten laws.
Exempting environment steps from laws would hide exactly the bugs this feature exists to find
(an action that trusts a membership that is gone).

### (d)3 An app that will one day write `members` itself: an explicit choice

Their access design (their point P1046): each pipeline keeps its own copy of members, and a
reply action `access.sync` writes `state.members`. That breaks `crux/outside-untouched`. Two
ways out:

**Option A: outside parts declare their writers.**
`outside: { members: { about: '...', writers: ['access.sync'] } }`.

- `crux/outside-untouched` and the runtime refusal let the listed actions write the part.
- Crux checks in the policy matrix that no persona can call a writer directly: a writer is only
  reachable as a reply. Otherwise the PR is blocked.
- `checkStore` becomes ambiguous for that part: it is written by the app and by the environment.
  `prepare` must seed what the other flow owns, while the store also saves what the app wrote.
  The store test has to know, field by field, who wrote what.
- `environment` and `access.sync` change the same part. A law can no longer tell, from the
  state alone, who changed it: only `history` can.
- One more concept to learn, and to keep the same in three languages.

**Option B: `outside` is transitional.** It describes only parts that the app never writes.

- When access migrates and the pipeline keeps its own copy, `members` leaves `outside` and
  becomes a part the app owns. Changes from the access flow arrive the way Crux already models
  the outside world: an effect or an event from a fake (an `access` cloud), handled by the reply
  action `access.sync`.
- That migration PR removes the `outside` entry (spec zone), removes the environment candidates
  and adds the fake (sim zone), and adds `access.sync` (pure zone, mutated like any action). It
  goes to a human, which is right: the ownership of a part changes.
- `crux/outside-untouched`, the runtime refusal and `prepare` stay exact, with no exception.
- The cost: when the move happens, the adopter rewrites the sim for that part (environment →
  fake events) in one PR.

**Recommendation: B.** A part with two owners is precisely what the step-by-step migration
removes. A writes it into the kernel for good, and blurs the three checks that make `outside`
worth having. The documentation will say that `outside` is a migration tool, and that a part
leaves it the day the app owns a copy.

**fwd.timeslots agrees with B.** Once access migrates, `members` leaves `outside`. Its changes
then come from a fake `access` cloud, applied by a reply-only `access.sync` action. Their
revocation delay (their point P1046) becomes a law about that action.

### (d)4 Valid generated values

- **Values come from the sim, not from Crux.** The engine draws among the candidates the sim
  returns; it never generates a value. With fixed persona ids (UUIDs if their store wants UUIDs),
  adds are chosen among declared personas that are not members, removals among those that are
  (section 2).
- **A duplicate add is not a step:** candidates equal to the current part are dropped before the
  pick (section 2).
- The docs will show this pattern. A change whose value the store refuses then shows up in
  `checkStore` as an issue at that step, with the seed.

## Agreed by fwd.timeslots

They agree with every recommendation: `prepare` (with its contract), no exemption for the old
laws, the ratchets judged on what exists on both sides, B, and values chosen by the sim. They
will rewrite `runs-are-permanent` and `uploader-is-known` to check membership at the step that
records the run or the upload.

## Relation to World.prev and World.history

- An environment step is a step: it sets `world.prev` (the state before the change) and appears
  in `world.history` as `{ action: 'env:<label>', who: { kind: 'system', id: 'crux:environment' }, input: { part }, outcome: 'changed', denied: false, changed: true }`.
  Laws can tell it apart by `who.id`.
- "Never changes" laws keep working: they compare `prev` and `state`. When the outside world may
  change the fact they talk about, they check it at the step that matters (see (d)2), or talk
  only about parts the app owns.
- Cross-flow laws become possible inside one key. Example: "a member removed by the access flow
  can no longer act on the pipeline". `history` shows the environment step that removed the
  member, and later actions by that member must be denied.
- `crux/outside-untouched` is itself a `prev`/`state` law, the one the engine runs for you.

## Not in this proposal

- **Laws across two keys** (two stores). The key stays the consistency boundary. Several apps in
  one config is step 16 of the plan.
- **Nested paths** in `outside` (`drops.*.latestVersion`). Possible later, as an extension of the
  same map. fwd.timeslots does not need them: its state is flat.
- **Weights** for environment candidates against scenarios. Today a sim can repeat a candidate to
  make it likelier. A weight field can come if adopters need it.

## Questions for the operator, and the answers (point 1056)

The operator validated the five recommendations as written: `outside` in `AppDef`, the runtime
refusal, the Rust literals may break, the ratchet rule in the same step, and option B.

1. `outside` in `AppDef` (spec zone, approved, enforceable in production) or in `SimDef`?
   fwd.timeslots prefers `AppDef`, as proposed.
2. Should the production runtime refuse a step that writes an outside part (before/after one
   action, never saved state against the next load), or is the simulation law enough?
3. Breaking the Rust `App` and `Sim` literals before 1.0: acceptable, or should Rust get a
   constructor with defaults first?
4. (c) Judge the coverage and score ratchets on what exists on both sides, as recommended: with
   step 13, or as its own step? It changes `crux pr` for every adopter.
5. (d)3 Option A (writers) or B (transitional, recommended, agreed by fwd.timeslots)?

## Implementation

- **TypeScript:** `AppDef.outside`, `SimDef.environment` returning `Change` items, the built-in
  law `crux/outside-untouched`, `CruxError('outside_part_changed')` in `createRuntime`, and
  `checkStore(..., { prepare })`. `crux check` counts the environment changes in the `laws` gate.
- **Python:** `define_app(outside=)`, `define_sim(environment=)`, `change(label, part, value)`,
  the same refusal in `create_runtime`.
- **Rust:** `App::outside`, `Sim::environment`, `Change::new`, the same refusal in the runtime.
  Every `App` and `Sim` literal gains a field (`outside: vec![]`, `environment: |_| vec![]`).
- **One engine:** the environment, its trace (`env members: carol leaves`), its history entry and
  the law run in the engine, for the three languages. `tests/polyglot.test.ts` checks that the
  same outside part and environment give the same runs step for step, and that the same writing
  bug breaks the law at the same seed and step, in the three languages.
- **`crux pr` (c):** the evidence weakens when `coverage.lost` is not empty, or when a mutant whose
  fingerprint exists on both sides was caught on the base and is not on the head (`score.lost`).
  A drop of the ratios alone no longer weakens it. Changed lines that never ran keep the rule they
  had: at least a review for verified code. Counting them as a weakening would have sent every
  change with an uncovered line to a human, and blocked it when it also edits the sim; that goes
  beyond what the step 11 rule protects.
