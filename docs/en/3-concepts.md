# 3 · Concepts

[Home](../../README.md) · [1 Tour](./1-start.md) · [2 Adopt](./2-adopt.md) · **3 Concepts** · [4 Reference](./4-reference.md) · [5 Trust](./5-trust.md) · [Français](../fr/3-concepts.md)

Eight ideas, each on one screen. Open the drawers when you want the detail.

## Zones

Every file is in exactly one zone, and the zone says what a change to it needs.

![Zones](../assets/en/01-zones.svg)

<details>
<summary>Details</summary>

- Zones are lists of globs in `crux.config.json`. They are tested in a fixed order — control, spec, sim, edge, pure, docs — and the first match wins.
- A file that matches nothing is `unknown` and needs a human. New kinds of files are therefore never trusted by accident.
- Hidden files and folders are control files by default. That covers CI configuration and agent instructions such as `.claude/`.
- When judging a change, the zone map comes from the base commit.

</details>

## The kernel

An application is a set of actions. Every action goes through the same four stages, in simulation and in production:

| Stage | What happens |
|---|---|
| guard | Built-in denials (anonymous, another tenant, unverified webhook), then your policy |
| run | The action receives a private copy of the state and returns the new state, an outcome and effects |
| vet | Every effect must name a declared cloud, operation and fields |
| mask | Logs are masked by field sensitivity before they leave |

<details>
<summary>Details</summary>

- **State is plain JSON.** No `Map`, `Date` or class instance. This makes it comparable, serializable, and the same thing in every environment.
- **Effects are data.** An action does not call a provider. It returns `{ cloud, op, input, key, reply }`. The simulation hands it to a fake; production hands it to an adapter. The answer returns later as another action, named by `reply`.
- **An action can hand data back.** `output` returns to the caller and is part of the compared behavior: changing it for no reason shows. A read is an action that changes nothing; in production `runtime.query` sends it through the same guard, writes nothing, and refuses an action that would change the state. Reads that depend on permissions therefore stay inside the kernel.
- **A read that needs a provider** is an ordinary command: the action checks the rights and asks for the effect, the reply action receives the result and hands it back in `output`. `dispatch` gives the caller the last `output` of the chain, and the list of replies in `replies`. The call to the provider stays inside the simulation, faults included.
- **Masking is deep and closed by default.** A value is shown only if its nearest classified key is `public` or `internal`. Unclassified keys are masked. Sensitive values from the current input are also scrubbed from free text.
- **Built-in denials cannot be loosened by a policy.** An action is reachable across tenants or anonymously only if the app lists it under `open`, which is a spec file.

</details>

## The simulation

![One simulated step](../assets/en/04-simulation.svg)

<details>
<summary>Details</summary>

- A run is a seed, a number of steps, and a fault rate. At each step the engine either delivers a message that is in flight or picks one of your scenarios.
- **Your code never implements faults.** The engine loses requests and replies, makes providers answer errors (status `error`, as an adapter that throws in production), duplicates replies and events, and delivers in any order. Faults hit the random steps only: while the system settles, every delivery succeeds.
- **A fake may fail on purpose.** It returns `error: 'why'` instead of a result, and the reply action receives status `error` with that text. Model a provider that is down for some key, and the path where your code gives up is reached in every run, not by luck.
- **"Settled" is decided by the engine**: nothing in flight, and the state no longer changes after running your `settle` jobs. A system that never becomes quiet fails the built-in law `crux/settles`.
- `always` laws run after every step. `settled` laws run each time the system settles and at the end of every run.
- **Facts another flow owns** are declared under `outside` in the app, and change only through the sim's `environment`: candidate changes the engine draws with the scenarios, skipping those that would change nothing. An environment change is a step laws see, not an action: no policy, no fault, no mutant, and never while the system settles. See [Facts another flow still owns](2-adopt.md#outside).
- Built-in laws: `crux/no-crash`, `crux/no-leak` (a sensitive value in a log or in a non-sensitive field of an effect), `crux/settles`, `crux/pure`, `crux/outside-untouched` (an action changed a part the app declares under `outside`).

</details>

## The constraint score

![The constraint score](../assets/en/03-constraint-score.svg)

<details>
<summary>Details</summary>

- Defects are compiled into the code once, each behind a switch, so trying hundreds of them needs no rebuild.
- A defect is **caught** when a law breaks or the code crashes. It is **not caught** when the sequence of outcomes, effects, logs or states differs from the original run while every law holds. It has **no effect** when nothing observable differs.
- Only code that actually ran is mutated; the rest shows up as missing coverage instead.
- **A law writes its own check.** A law that calls a helper from the pure zone changes with it: a defect in the helper bends the code and the law the same way, and goes unnoticed. `crux check` and `crux pr` warn about it (`law-uses-pure`) without failing a gate. Importing types is fine: a type carries no defect. In Python and Rust, a `CamelCase` name is taken for a type.
- Each open question has a fingerprint that survives line moves. Listing it under `accept` in `crux.config.json`, with a reason, takes it out of the score.
- The score is relative. Its absolute value depends on the operators; its movement between two commits is what the verdict uses.

</details>

## Verdicts

![What happens when you run crux pr](../assets/en/02-pr-pipeline.svg)

<details>
<summary>Details</summary>

The zones of the changed files set a minimum. Evidence then raises it, never lowers it.

| Condition | Effect |
|---|---|
| A gate fails on the change | blocked |
| The evidence weakens, a sim file changed, and the change adds no action | blocked |
| The evidence weakens, a sim file changed, and the change adds an action | human: new actions need new scenarios and share the step budget |
| The evidence weakens otherwise | human |
| The who-may-do-what matrix changed | human |
| Verified code changed and behavior differs from the base | at least review |
| Verified code changed and a changed line never ran | at least review |
| A question appears that the base did not have | at least review |
| None of the above, and only pure or docs files changed | auto |

The evidence weakens when, on code that exists on both sides, a statement that ran on the base no longer runs (`coverage.lost`), or a defect the laws caught on the base is no longer caught (`score.lost`). The reasons name the first ones and `evidence.json` lists them all. Code deleted in the change weakens nothing, even when its removal lowers the score or the coverage ratio: the ratios stay in the evidence, for information.

"Behavior" is the full sequence of outcomes, effects, masked logs, application state and fake-cloud state, for every run.

</details>

## The sandbox

![Capabilities are removed, not linted](../assets/en/05-sandbox.svg)

<details>
<summary>Details</summary>

- Inside the sandbox a pure file may import pure and spec files; a spec file may import spec and pure files; a sim file may import sim, pure and spec files. Edge, control, docs and unknown files cannot be loaded at all.
- Packages must be listed in `sandbox.allowPackages`. Node built-ins are never available to project code; in Python a short list of standard modules is (`json`, `math`, `re`, `dataclasses`, `decimal`...), and the rest is refused.
- Tripwires report the statement that was running: `Date.now() reads the wall clock at src/actions/reserve.ts:16`.
- After the runs, a few seeds are replayed. A different result means state is kept somewhere outside the application state.

</details>

## Containment

![The app is the only door](../assets/en/08-contained.svg)

<details>
<summary>Details</summary>

- The sandbox proves things about the code it runs. Containment asks the opposite question: does the rest of the code use it?
- Files in the edge zone, and files in no zone, are read without being run. If one imports a pure file or a sim file, the `contained` gate fails and names both files. Importing spec files is expected: that is how the entry point gets the app.
- In TypeScript, type-only imports do not count. In Rust, paths written in the code (`crate::actions::...`) count as well as `use` lines.
- The gate also prints the share of source lines per zone. There is no threshold on it: it is there to be read, and to be compared from one month to the next.
- What it cannot see: logic that is rewritten in a handler instead of imported, and imports built from strings at run time. Edge files are always reviewed, and that review is what covers those.

</details>

## Languages

![One engine, three languages](../assets/en/07-languages.svg)

<details>
<summary>Details</summary>

- The engine, the mutation measure, the comparison with the base and the verdict exist once. An application answers a small set of requests in JSON: describe yourself, dispatch this command, check these laws, let this fake handle this effect, list the scenarios.
- The kernel — guard, run, vet, mask — exists in each language, because it must also run in production. The three kernels are kept in step by a test: the three ticket-box examples must produce the same runs on the same seeds.
- Each language is instrumented in its own syntax: the TypeScript compiler API, Python's `ast` module, and `syn` for Rust. A Rust defect that does not type-check is switched off and the build repeated.
- Numbers cross the boundary as JSON numbers. Keep amounts in integers, as you would anyway.

</details>
