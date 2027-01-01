# Several apps in one Crux project

Status: accepted (point 1065), implemented.
Origin: fwd.timeslots. Their next flows, access and drafts, are separate apps with their own
store keys, and they share domain types and helpers with the pipeline. Step 16 of the plan.

## The problem

One `crux.config.json` names one `sim`, so one project verifies one app. Two apps can live in two
directories with a config each, but then they cannot share pure code: the sandbox refuses an
import from outside the project. fwd.timeslots would have to copy the shared types into each
directory and keep the copies in step by hand.

What has to stay true:

- **One app, one key, one state.** A law still sees one state. Several apps in a project do not
  make laws across two keys possible: that stays a documented limit (the pattern is a local copy
  plus an effect with a reply).
- **Shared pure code is verified once, by all the apps that use it.** A defect in a shared helper
  counts once in the score, and it is caught if any app's laws catch it.
- **A project with one app behaves exactly as today**: same config, same output, same evidence.

## Proposal

### 1. The config lists the apps

```json
{
  "version": 1,
  "apps": [
    { "name": "pipeline", "sim": "src/pipeline/sim.ts" },
    { "name": "access", "sim": "src/access/sim.ts" }
  ]
}
```

- `apps` replaces `sim`. `sim` alone stays valid and means one app. Giving both is an error.
- `name` must equal the `name` of the app the sim loads: it is checked when the sim loads, so a
  config that points at the wrong sim fails the `loads` gate.
- All the apps of a project are in one language (one sandbox, one build). Mixing `.ts` and `.py`
  entries is an error in the config.
- Zones, simulation settings, gates, sandbox and `accept` are shared by all the apps. One set of
  rules for the project is what the zones need: a file has one zone, whichever app uses it.

### 2. `crux check` runs each app, then judges the project once

Each app runs in its own sandbox, as a project does today, with the same seeds. Then:

| Gate | How it is judged |
|---|---|
| `loads`, `laws`, `pure`, `deterministic`, `not-vacuous` | Per app. The gate fails when it fails for one app; its detail names the app: `[access] 2 of 150 runs broke a law...` |
| `coverage` | Once, on the union. A pure statement is covered when one app's simulation ran it. A shared file is not counted twice, and a file only one app imports is not "never loaded" for the others |
| `score` | Once, on the union. A mutant of a shared file is one mutant (one fingerprint): caught if one app's laws catch it; otherwise not caught if one app shows a difference; otherwise without effect |
| `contained` | Once, for the project, as today |

With one app, every detail is printed exactly as today, without the `[name]` prefix.

**Why one score and one coverage, not one per app?** Per app, a helper that only `access` calls
would be "never ran" for `pipeline`, and its coverage would fail for code that is not its own.
And a defect in a shared helper that `pipeline` catches would be "not caught" in the score of
`access`. The union says what is true for the project: is this code exercised, and does a law
somewhere catch a defect in it.

### 3. `crux pr` compares app by app

- **Behavior** is compared per app, on the same seeds. The first difference names the app:
  `Behavior changed in access (seed 3, step 12): ...`.
- **The policy matrix** is per app. A change of who-may-do-what in any app goes to a human, and
  `policy.changes` entries carry `app`.
- **An app added or removed** changes the config (control zone), so a human decides anyway.
  The evidence says which.
- **The ratchets** (`coverage.lost`, `score.lost`) and `newQuestions` work on the union, by file
  and fingerprint, as today.
- `evidence.json` gains `apps: [{ name, behavior, matrix }]`. The top-level `behavior` and
  `policy` stay, as the summary over the apps, so a CI that reads them keeps working.

### 4. The three languages

- **TypeScript:** each `sim` is a module that default-exports `defineSim(...)`, as today.
- **Python:** each `sim` is a module with a `sim` variable. The import root is the folder of the
  sims today (`src/`), so the sims of one project sit in the same folder:
  `src/pipeline_sim.py`, `src/access_sim.py`, importing `pipeline.app`, `access.app` and the
  shared `domain`. A config whose Python sims are in different folders is an error.
- **Rust:** one crate, built once. `crux::export!` takes several sims:
  `crux::export!(crate::pipeline::sim::sim, crate::access::sim::sim);`. The verifier asks the
  module for the app named in the config. `sim` for a Rust app names the file that defines it,
  as today; only its existence is checked.

### 5. Cost

Each app runs its own seeds and its own mutants: a project with two apps takes about twice the
time of one, and a shared file's mutants run in each app that reaches them. `mutation.budgetMs`
is per app. If that is too slow, a later step can skip a shared mutant in the next apps once
one app has caught it.

## Not in this proposal

- Laws across two apps or two keys.
- Different settings or gates per app.
- Mixing languages in one project.

## Questions for the operator, and the answers (point 1065)

1. `apps` with a `name` checked against the app (recommended), or a plain list of sim paths?
   **`apps` with a checked `name`.**
2. One score and one coverage on the union (recommended), or one per app?
   **One score and one coverage, on the union.**
3. Rust: several sims in one crate through `crux::export!` (recommended), or one crate per app?
   **One crate, several sims through `crux::export!`.**

## Implementation

- `parseConfig` turns `sim` alone into one app without a name, and checks `apps`: a name and a
  sim for each, names unique, one language, Python sims in one folder. Giving both is an error.
- `runSandboxes` runs each app in its own sandbox; a Rust crate is built once for all of them.
  An app whose simulation loads another app than the one named fails `loads`.
- `evaluateApps` passes the per-app gates app by app and judges `coverage` and `score` on
  `unite(...)`: a statement is its file, its lines and its rank among the statements on the same
  lines; a mutant is its fingerprint, with the strongest result any app got (caught, then not
  caught, then without effect). With one app the report is the app's own and no gate has a
  prefix.
- `crux pr` runs the head with the apps of the head's config and the base with its own; each head
  app is compared with the base app of the same name (with one app on each side, they are the same
  app whatever its name). `evidence.json` gains `apps` and `appsChanged`, only with several apps;
  policy changes carry `app` then.
- Rust: `crux::export!` takes one path or several. The module gains `crux_select`, which the
  runner calls before anything else (and again after a panic starts a fresh instance) with the
  name from the config; without a name the crate must export exactly one simulation.
- Zones are read from the base, as every rule: a new app whose files need new zones is classified
  in one change and listed in the next. Both changes go to a human (the config is a control file).
- Tests: `tests/apps.test.ts` (config, a one-app project as today, per-app gates, the union,
  `crux pr` per app, an app added, Rust selection) and a polyglot test that runs a second app, a
  waiting list sharing the box office's domain code, in the three languages.
