# 4 · Reference

[Home](../../README.md) · [1 Tour](./1-start.md) · [2 Adopt](./2-adopt.md) · [3 Concepts](./3-concepts.md) · **4 Reference** · [5 Trust](./5-trust.md) · [Français](../fr/4-reference.md)

## Command line

| Command | What it does | Exit code |
|---|---|---|
| `crux2 init <dir>` | Creates the starter project | 0 |
| `crux2 check [dir] [--no-mutation] [--json]` | Runs the seven gates on the current tree | 0 green, 1 not green |
| `crux2 questions [dir]` | Lists behavior no law covers | 0 green, 1 not green |
| `crux2 pr [dir] --base <ref> [--out <dir>] [--lang en\|fr] [--no-mutation] [--json]` | Computes the verdict for the working tree against `<ref>`; writes `evidence.json` and `report.html` to `crux-out/` | 0 unless blocked |
| `crux2 zone <file...>` | Prints the zone of each file and what a change needs | 0 |

`crux2 pr` compares the working tree, including uncommitted and untracked files, with the merge base of `<ref>` and `HEAD`. In GitHub Actions it also writes `verdict=<value>` to the step outputs.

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
| `sim` | Module that default-exports `defineSim(...)` | `src/sim.ts` |
| `zones.<zone>` | Globs (`*`, `**`, `?`). A zone you list replaces its default | see below |
| `simulation.seeds` / `steps` / `faultRate` | Runs, steps per run, probability of a fault per effect | 150 / 24 / 0.3 |
| `mutation.seeds` | Runs per injected defect | 40 |
| `mutation.budgetMs` | Time limit for all defects; the rest are reported as not evaluated | 60000 |
| `gates.minScore` / `minCoverage` | Floors for the score and coverage gates | 0.6 / 0.8 |
| `sandbox.allowPackages` | npm packages that verified code may import | none |
| `accept` | Questions a person accepted, by fingerprint, with the reason | none |

Default zones, tested in this order:

| Zone | Globs |
|---|---|
| control | `.*`, `.*/**`, `**/AGENTS.md`, `**/CLAUDE.md`, `CODEOWNERS`, `crux.config.json`, `**/package.json`, lockfiles, `**/tsconfig*.json`, `Dockerfile*`, `Makefile`, `scripts/**` |
| spec | `src/laws/**`, `src/policy.ts`, `src/app.ts`, `src/clouds/*/contract.ts`, `src/platform/**` |
| sim | `src/sim.ts`, `src/sim/**`, `src/clouds/*/fake.ts`, `tests/**`, `**/*.test.ts` |
| edge | `src/clouds/*/adapter.ts`, `src/surface/**`, `src/workers/**`, `src/main.ts` |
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

## Application API

Everything is imported from `@vaubaan/crux-v2`.

```ts
defineApp<S>({ name, tenant, init, actions, policy, personas, open?, clouds, fields?, laws })
defineAction<S>({ name, about, run: (state, input, ctx) => ({ state, outcome, effects?, log? }) })
defineCloud({ name, about, ops, fields })          // fields: public | internal | pii | secret
defineLaw<S>({ id, statement, when: 'always' | 'settled', check: (world) => true | 'why not' })
defineFake<C>({ init, handle: (cloud, effect) => ({ cloud, result?, events? }) })
defineSim({ app, fakes, scenarios: (world) => Candidate[], settle?: (world) => Candidate[] })
createRuntime(app, { adapters, store, log?, now?, timeoutMs? })   // production
```

| Type | Fields |
|---|---|
| `Principal` | `kind` (`user`, `agent`, `webhook`, `system`, `anonymous`), `id`, `tenant?`, `roles?`, `scopes?`, `verified?`, `approved?` |
| `Ctx` | `who`, `tenant`, `now` (logical clock), `seq` (dispatch counter) |
| `Effect` | `cloud`, `op`, `input`, `key` (idempotency), `reply?` (action that receives the answer) |
| `EffectReply` | `key`, `status` (`ok`, `error`, `timeout`), `result` |
| `World` | `state`, `clouds`, `logs`, `now`, `last?` |
| `World.last` | `action`, `input`, `who`, `tenant`, `outcome`, `denied`, `changed` |
| `Candidate` | `action`, `input?`, `as` (a principal), `tenant?`, `label?` |

Law ids starting with `crux/` are reserved.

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

Defects are placed only inside functions of pure-zone files. Loops carry an iteration budget, so a defect cannot hang a run.

## `evidence.json`

| Field | Content |
|---|---|
| `schema` | `crux-evidence/1` |
| `project`, `base`, `app`, `ms` | Project path, base ref and commit, app summary, duration |
| `verdict` | `auto`, `review`, `human` or `blocked` |
| `floor` | Strictest route required by the zones alone |
| `reasons` | Sentences in English and French |
| `files` | Path, status, zone and route of each changed file |
| `gates` | The seven gates with their detail |
| `behavior` | `identical`, `different` (with the first differing step) or `no-base` |
| `diffCoverage` | Changed executable lines, how many ran, and the ones that did not |
| `score`, `coverage` | Values for head and base |
| `questions`, `newQuestions` | Open questions with their witness run; fingerprints absent from the base |
| `policy` | The who-may-do-what matrix and its changes |
| `rulesFrom` | `base`, or `head` when the base has no configuration yet |
