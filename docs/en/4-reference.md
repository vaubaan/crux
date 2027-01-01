# 4 · Reference

[Home](../../README.md) · [1 Tour](./1-start.md) · [2 Adopt](./2-adopt.md) · [3 Concepts](./3-concepts.md) · **4 Reference** · [5 Trust](./5-trust.md) · [Français](../fr/4-reference.md)

## Command line

| Command | What it does | Exit code |
|---|---|---|
| `crux init <dir> [--stack ts\|python\|rust]` | Creates the starter project in the given language (default `ts`) | 0 |
| `crux check [dir] [--no-mutation] [--json] [--seeds <n>] [--steps <n>]` | Runs the eight gates on the current tree | 0 green, 1 not green |
| `crux questions [dir]` | Lists behavior no law covers | 0 green, 1 not green |
| `crux pr [dir] --base <ref> [--out <dir>] [--lang en\|fr] [--no-mutation] [--json] [--full] [--no-cache]` | Computes the verdict for the working tree against `<ref>`; writes `evidence.json` and `report.html` to `crux-out/` | 0 unless blocked |
| `crux zone <file...>` | Prints the zone of each file and what a change needs | 0 |

`crux pr` compares the working tree, including uncommitted and untracked files, with the merge base of `<ref>` and `HEAD`. In GitHub Actions it also writes `verdict=<value>` to the step outputs.

`crux pr` runs nothing again when every changed file is in the docs or edge zone, or in no zone: the simulation does not load those files, so the verdict follows from the zones and the `contained` check (`--full` forces the complete run). The result of the base commit is cached in `CRUX_CACHE` (`~/.cache/crux` by default), by commit, configuration and tool version; `--no-cache` ignores it. `--seeds` and `--steps` override the simulation size of the configuration for one `crux check` run.

The rules of `crux pr` come from the base. A change may still raise these settings in its own `crux.config.json`: `simulation.seeds`, `simulation.steps`, `mutation.seeds`, `mutation.budgetMs`, `gates.minScore`, `gates.minCoverage`. The larger value is used, for the base and the head alike, and listed in `strengthened`. A lower value in the head is ignored. `simulation.faultRate` always comes from the base: more faults reach the ordinary paths less often, so it is not simply stronger.

`crux check --json` gives `coverage` as `{ ratio, uncovered }`, where `uncovered` lists the pure statements that never ran as `{ file, line }`, and `warnings`, the sentences printed after the gates as `warn` lines. Today they report a law that uses code from the pure zone; they never fail a gate.

| The project is in | The machine also needs | Setting |
|---|---|---|
| TypeScript | — | |
| Python | Python 3.10 or newer, on Linux or macOS | `CRUX_PYTHON` names the interpreter (default `python3`) |
| Rust | cargo and the `wasm32-unknown-unknown` target | `CRUX_CACHE` names the build cache (default `~/.cache/crux`). Each project is built on its own; with cargo 1.91 or later, dependencies are compiled once for all projects, with an older cargo once per project |

## `crux.config.json`

```json
{
  "version": 1,
  "sim": "src/sim.ts",
  "zones": { "pure": ["src/actions/**", "src/domain/**"] },
  "simulation": { "seeds": 150, "steps": 24, "faultRate": 0.3 },
  "mutation": { "seeds": 40, "budgetMs": 60000 },
  "gates": { "minScore": 0.6, "minCoverage": 0.8 },
  "sandbox": { "allowPackages": [] },
  "accept": [{ "mutant": "36caf295", "why": "Initial capacity is data, not behavior." }]
}
```

| Key | Meaning | Default |
|---|---|---|
| `sim` | The simulation entry. Its extension selects the language: a `.ts` module that default-exports `defineSim(...)`, a `.py` module with a `sim` variable, or a `.rs` file of a crate that calls `crux::export!` | `src/sim.ts` |
| `apps` | Instead of `sim`, the [apps of the project](2-adopt.md#apps): `[{ "name", "sim" }]`. `name` must be the name of the app its simulation loads. One language for all; in Python, one folder for all the simulations. Giving `apps` and `sim` is an error | one app, `sim` |
| `zones.<zone>` | Globs (`*`, `**`, `?`). A zone you list replaces its default | see below |
| `simulation.seeds` / `steps` / `faultRate` | Runs, steps per run, probability of a fault per effect | 150 / 24 / 0.3 |
| `mutation.seeds` | Runs per injected defect | 40 |
| `mutation.budgetMs` | Time limit for all defects; the rest are reported as not evaluated | 60000 |
| `gates.minScore` / `minCoverage` | Floors for the score and coverage gates | 0.6 / 0.8 |
| `sandbox.allowPackages` | Packages that verified code may import (npm or Python). In Rust, dependencies are those of `Cargo.toml`, a control file | none |
| `accept` | Questions a person accepted, by fingerprint, with the reason | none |

Default zones, tested in this order:

| Zone | Globs |
|---|---|
| control | `.*`, `.*/**`, `**/AGENTS.md`, `**/CLAUDE.md`, `CODEOWNERS`, `crux.config.json`, manifests and lockfiles (`package.json`, `pyproject.toml`, `requirements*.txt`, `setup.py`, `Cargo.toml`, `Cargo.lock`...), `**/tsconfig*.json`, `**/build.rs`, `**/rust-toolchain*`, `Dockerfile*`, `Makefile`, `scripts/**` |
| spec | `src/laws/**`, `src/laws.*`, `src/policy.*`, `src/app.*`, `src/lib.rs`, `src/clouds/*/contract.*`, `src/clouds/mod.rs`, `src/clouds/*/mod.rs`, `src/platform/**` |
| sim | `src/sim.*`, `src/sim/**`, `src/clouds/*/fake.*`, `tests/**`, `**/*.test.ts`, `**/test_*.py` |
| edge | `src/clouds/*/adapter.*`, `src/surface/**`, `src/workers/**`, `src/main.*` |
| pure | `src/actions/**`, `src/domain/**` |
| docs | `docs/**`, `**/*.md`, `LICENSE` |

## Gates

| Gate | Passes when |
|---|---|
| `loads` | The simulation loads in the sandbox, with no denied import |
| `laws` | No law, built-in or yours, breaks in any run |
| `pure` | No tripwire fired (clock, randomness, timers, network, console) |
| `deterministic` | Replaying seeds gives the same runs |
| `not-vacuous` | There is at least one law, every law was evaluated, every action succeeded at least once |
| `coverage` | The share of pure statements that ran is at least `minCoverage` |
| `score` | The constraint score is at least `minScore` |
| `contained` | No file in the edge zone or outside every zone imports a pure or sim file. Its detail gives the share of source lines per zone |

With [several apps](2-adopt.md#apps), each app passes `loads`, `laws`, `pure`, `deterministic` and `not-vacuous`, and the detail starts with the app's name in brackets; `coverage`, `score` and `contained` are judged once, for the project.

## Application API

Everything is imported from `@vaubaan/crux`. `@vaubaan/crux/runtime` holds the same API without the simulation (`defineFake`, `defineSim`, `runSim`, `seededRng`, `BUILTIN_LAWS`, `checkStore`), and imports no Node module: use it in code bundled for an edge function, Deno or a browser.

```ts
defineApp<S>({ name, tenant, init, actions, policy, personas, open?, clouds, fields?, laws, outside? })
defineAction<S>({ name, about, run: (state, input, ctx) => ({ state, outcome, effects?, log?, output? }) })   // output: any plain data, interface types included; checked when the action returns (not_json)
defineCloud({ name, about, ops, fields })          // fields: public | internal | pii | secret
defineLaw<S>({ id, statement, when: 'always' | 'settled', check: (world) => true | 'why not' })
defineFake<C>({ init, handle: (cloud, effect) => ({ cloud, result?, error?, events? }) })
defineSim({ app, fakes, scenarios: (world) => Candidate[], settle?: (world) => Candidate[], environment?: (world) => Change[] })
createRuntime(app, { adapters, store, log?, now?, timeoutMs?, timeouts? })   // production: { dispatch(command), query(command), recover() }; dispatch → { outcome, denied, output?, replies? }
// Store<S>: { transact(step) } where step(saved | undefined) returns { save?, value }, and saved is { state, outbox, seq }
checkStore(sim, (seed) => store, { seeds?, steps?, faultRate?, prepare? })   // tests: { states, issues: [{ seed, step, where, wrote, read }] }
// prepare({ seed, step, state, outside }): awaited before the transact that writes exactly `state`, no other write in between
```

| Type | Fields |
|---|---|
| `Principal` | `kind` (`user`, `agent`, `webhook`, `system`, `anonymous`), `id`, `tenant?`, `roles?`, `scopes?`, `verified?`, `approved?`, `onBehalfOf?` |
| `Ctx` | `who`, `tenant`, `now` (logical clock), `seq` (dispatch counter) |
| `Effect` | `cloud`, `op`, `input`, `key` (idempotency), `reply?` (action that receives the answer; without it the effect is fire-and-forget and may be lost) |
| `EffectReply` | `key`, `status` (`ok`, `error`, `timeout`), `result` |
| `World` | `state`, `clouds`, `logs`, `now`, `last?`, `prev?` (the state before `last`), `history` (every command of the run, oldest first, `last` included: replies, events and denied commands too; inputs are not masked) |
| `World.last`, each entry of `World.history` | `action`, `input`, `who`, `tenant`, `outcome`, `denied`, `changed`, `output?` |
| `Candidate` | `action`, `input?`, `as` (a principal), `tenant?`, `label?` |
| `Change` | `label`, `part` (a key of `outside`), `value` (its new value, plain JSON) |
| `outside` | Top-level keys of the state another flow owns, each with one sentence saying who. No action may change them: `crux/outside-untouched` in simulation, `CruxError('outside_part_changed')` in the runtime |

Law ids starting with `crux/` are reserved.

<details>
<summary><strong>Python</strong> — <code>from crux import ...</code></summary>

```python
define_app(name=, tenant=, init=, actions=, policy=, personas=, open=, clouds=, fields=, laws=, outside=)
@action("ticket.reserve", "Reserve a seat")      # def reserve(state, input, ctx): return step(state, "reserved", effects=[...], output=...)
define_cloud(name=, about=, ops=, fields=)
@law("no-overselling", "We never hold more seats than the venue has.")   # def check(world): return True or "why not"
define_fake(init=, handle=)                      # handle(cloud, effect) -> {"cloud": ..., "result": ..., "error": ..., "events": [...]}
define_sim(app=, fakes=, scenarios=, settle=, environment=)    # the sim module exposes it as `sim`; environment(world) returns change(label, part, value) items
create_runtime(app, adapters, store=None, log=None, now=None)   # production: .dispatch(command), .query(command), .recover()
```

State, principals, effects and steps are plain dicts and lists. `effect(cloud=, op=, key=, input=, reply=)`, `allow("why")` and `deny("why")` build them. Add `when="settled"` to `@law` for a settled law. A law reads `world.state`, `world.last` (a dict), `world.history` (a list of dicts) and `world.prev`, `None` before the first step. The example is the reference: [`examples/ticket-box-python`](../../examples/ticket-box-python).

</details>

<details>
<summary><strong>Rust</strong> — <code>use crux::...</code></summary>

```rust
App { name, tenant, init, actions, policy, personas, open, clouds, fields, laws, outside }   // outside: vec![(part, "who owns it")], vec![] if none
Action { name, about, run }        // fn run(state: S, input: Value, ctx: &Ctx) -> Step<S>
Step::new(state, "reserved").effects(vec![...]).output(json!({ ... }))
Effect::new("payments", "charge", key, json!({ ... })).reply("payment.settled")
Law { id, statement, when: When::Always | When::Settled, check }   // fn(&World<S>) -> Result<(), String>
Fake::new(init, handle)            // a typed model of the provider; FakeReply::new(cloud).result(...) or .error("why")
Sim { app, fakes, scenarios, settle, environment }   // environment: fn(&World<S>) -> Vec<Change>, |_| vec![] if none
Change::new("carol joins", "members", value)
crux::export!(crate::sim::sim);    // once, in src/lib.rs; several apps: crux::export!(crate::a::sim, crate::b::sim);
create_runtime(app, adapters, store, now)   // production: .dispatch(command), .query(command), .recover()
```

The state is any `serde` type; `Cargo.toml` needs `crate-type = ["cdylib", "rlib"]`. Use `IndexMap` rather than `HashMap` so that iteration order is stable. A law reads `world.prev` as an `Option<S>` and `world.history` as a `Vec<LastStep>`. The example is the reference: [`examples/ticket-box-rust`](../../examples/ticket-box-rust).

</details>

## Injected defects

| Family | Example |
|---|---|
| boundary | `<` becomes `<=` |
| negated | `===` becomes `!==`, `<` becomes `>=` |
| guard | an `if` or `? :` condition is forced to true, then to false |
| logic | `&&` becomes `\|\|` |
| negation-removed | `!x` becomes `x` |
| arithmetic | `+` becomes `-`, `*` becomes `/` |
| constant | `0` becomes `1`, `n` becomes `n + 1` |
| boolean-flipped | `true` becomes `false` |
| list-emptied | `[a, b]` becomes `[]` |
| statement-removed | a call, an assignment or a `delete` is skipped |

Defects are placed only inside functions of pure-zone files. Loops carry an iteration budget, so a defect cannot hang a run. The families are the same in the three languages, written in each syntax (`==` and `!=`, `and` and `or`, `not`, `is`, `in` in Python; `vec![]` in Rust). In Rust a defect that does not compile is dropped.

## `evidence.json`

| Field | Content |
|---|---|
| `schema` | `crux-evidence/1` |
| `project`, `base`, `app`, `ms` | Project path, base ref and commit, app summary, duration |
| `verdict` | `auto`, `review`, `human` or `blocked` |
| `floor` | Strictest route required by the zones alone |
| `reasons` | Sentences in English and French |
| `files` | Path, status, zone and route of each changed file |
| `gates` | The gates with their detail |
| `behavior` | `identical`, `different` (with the first differing step), `no-base`, or `not-run` when no simulated file changed. With several apps, the first app whose behavior changed: `firstDifference.app` names it |
| `diffCoverage` | Changed executable lines, how many ran, and the ones that did not |
| `score` | Values for head and base; `lost`, the defects the laws caught on the base and no longer catch, on code still there, as `{ fingerprint, file, line, op, before, change }` |
| `coverage` | `head` and `base` ratios; `uncovered.head` and `uncovered.base`, the statements that never ran; `lost`, the statements that ran on the base and no longer run, at their head line |
| `strengthened` | Settings the change raised, with the base and head values; both sides ran with them |
| `questions` | Open questions with their witness run |
| `newQuestions` | Questions absent from the base, as `{ fingerprint, file, line, op, before, change }`: the fingerprint survives line moves, `file` and `line` are on the head, `before` is the source text the defect replaces and `change` what it becomes. The witness run is in `questions`, under the same fingerprint |
| `warnings` | What deserves a look in the head without changing the verdict, as in `crux check --json`; each one is also a reason |
| `policy` | The who-may-do-what matrix and its changes. With several apps, each change carries `app`, and the matrices are in `apps` |
| `apps` | Only with several apps: `{ name, behavior, matrix }` for each app of the head, compared with the base app of the same name |
| `appsChanged` | Only when the change adds or removes an app: `{ added, removed }`, by name |
| `rulesFrom` | `base`, or `head` when the base has no configuration yet |
| `simulated`, `baseCached` | Whether the simulation was run again; whether the base result came from the cache |
