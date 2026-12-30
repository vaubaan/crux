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

Give the agent the laws and this instruction: *make `npx crux2 check` green without editing anything in the spec zone*. The loop is fast, a few seconds per run on the example, so the agent can iterate on its own.

Three things usually surface during this step:

1. **Lost replies.** The engine drops answers from providers. Code without a retry path fails the settled laws at once.
2. **Hidden inputs.** A `Date.now()` or an environment read is reported with file and line. Replace it with `ctx.now`, or pass the value in the action input.
3. **Questions.** `npx crux2 questions` lists behavior no law covers. Bring those to the person who wrote the laws.

Your existing code calls the new flow through the production runtime:

```ts
import { createRuntime } from '@vaubaan/crux-v2';
const runtime = createRuntime(app, { adapters, store });
await runtime.dispatch({ action: 'ticket.reserve', input, who });
```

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

Zones you do not list keep their defaults. Run `npx crux2 zone <file>` to check where a file lands.

</details>

## Step 4 — Run `crux2 pr` in CI, report only (one hour)

Copy `.github/workflows/crux.yml` from the starter project and remove the `merge` job for now. Each pull request then gets a verdict and a report as a build artifact. Read them next to your usual reviews for a week or two and see whether you agree.

Two details of that workflow matter:

- The verifying job has `contents: read` and no secrets.
- Crux is installed from the **base** branch's lockfile, with install scripts disabled, so a pull request cannot replace its own judge.

## Step 5 — Turn on auto-merge (one hour)

1. Add `CODEOWNERS` entries for the spec and control zones (the starter has an example).
2. In branch protection, require the `verify` check and code-owner review.
3. Restore the `merge` job. It runs only when the verdict is `auto`, in a separate job that never checks out the change.

From then on a behavior-preserving change to verified code merges without anyone reading it, and everything else arrives with a one-page report.

## Telling your agents

The starter project includes an `AGENTS.md`. The three sentences that matter:

- Run `npx crux2 check` before opening a pull request; it must be green.
- `npx crux2 zone <file>` tells you what a change to a file requires.
- Never edit a spec file to make a check pass. Say what is in your way instead.

## Coming from Crux v1

| v1 | v2 |
|---|---|
| `syncs/` | `actions/` |
| `domain/policies.ts` | `policy.ts` |
| `harness.ts` with `generateActions`, `isSettled`, fault handling | `sim.ts` with `scenarios` and `settle`. Faults and "settled" belong to the engine. |
| `[LAW]`, `[IMPL]`, `[REFACTOR]` title prefixes | None. The verdict is computed from the diff. |
| `crux lint` (`ARCH-001..012`) | Replaced by the sandbox. There is no linter. |
| `crux verify`, `crux diff`, `crux pr-check`, `crux board` | `crux2 check` and `crux2 pr` |
| State with `Map`, `Date`, class instances | Plain JSON only |
| Effects executed by your `executeEffect` | Effects are data; replies come back as actions |
| Python and Rust ports | Not available |
