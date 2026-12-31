# 5 · Trust model and limits

[Home](../../README.md) · [1 Tour](./1-start.md) · [2 Adopt](./2-adopt.md) · [3 Concepts](./3-concepts.md) · [4 Reference](./4-reference.md) · **5 Trust** · [Français](../fr/5-trust.md)

A tool that decides what nobody reads has to be clear about what it knows. This page separates three things: what is enforced, what is measured, and what is not covered.

## Enforced: true by construction

| Property | How |
|---|---|
| Verified code has no network, clock, randomness, timers, environment, file writes or child processes | It runs in a child process with Node's permission model, an empty environment, replaced globals and a module resolver that denies built-ins |
| Verified code cannot import adapters, undeclared packages, or files outside the project | Imports are resolved per zone inside the sandbox |
| A change cannot reclassify its own files | The zone map is read from the base commit |
| A change cannot merge itself | The verifying job has read-only permissions; merging happens in a separate job that never checks out the change |
| Moving a file out of a protected folder is visible | Rename detection is off: a move is a deletion plus an addition |
| Anonymous, cross-tenant and unverified-webhook callers are denied | The kernel refuses them before the policy runs |
| Logs do not carry unclassified or sensitive fields | Deep masking in the kernel, closed by default |
| A report cannot be forged by printing one | Reports are tagged with a random value only the orchestrator knows |

Every row the tool enforces itself has a test; the merge separation is a property of the CI workflow. `tests/sandbox.test.ts` is a suite of evasions, most of which went unnoticed by the v1 linter.

## Measured: evidence, with its size

| Claim | What it rests on |
|---|---|
| "No law broke" | 150 seeded runs of 24 steps by default, with injected faults |
| "Behavior is identical to the base" | The same runs give the same sequence of outcomes, effects, logs and states, **and** every changed line was executed |
| "Laws constrain the code" | The share of injected defects a law caught |

These are samples. A difference that only appears after a sequence the scenarios never produce is not seen. The diff-coverage rule narrows that gap, since a changed line that never ran blocks the automatic route, but it does not close it. Raise `seeds` and `steps` when the stakes justify it.

## Not covered

- **Adapters and other edge code.** The simulation does not run them. They are always reviewed.
- **Fidelity of the fakes.** If a fake is more forgiving than the real provider, the simulation is too. Test your fakes against the provider's sandbox.
- **The quality of the laws you did not write.** The score shows gaps in the laws relative to the code, not requirements nobody thought of.
- **Concurrency inside one process.** The kernel has a single writer. Running several writers on one state is outside the model.

## Residual risks

**Tampering inside the sandbox.** Verified code shares a process with the simulation engine. It cannot reach the network, the disk or any credential, but code written to deceive could alter shared JavaScript objects so that the engine reports false results. Opportunistic shortcuts, which is what agents under pressure produce, are covered; a deliberate attack on the engine from inside is not. Such code would have to be in the diff, in the pure zone. Judging laws in a second process is the planned fix.

**Network.** Node's permission model is used here for files and processes. Network access is removed separately, by denying the modules that open sockets and by replacing the global functions that do.

**Operators are finite.** A score of 100% means every defect this tool knows how to inject was caught, not that the code is correct.

## How v2 answers the v1 review

| Finding in v1 | In v2 |
|---|---|
| Auto-merge covered adapters and surface code the diff never exercised | Only pure and docs files can take the automatic route |
| Behavioral diff limited to depth 3 and 80 states | Differential replay on every run, plus coverage of the changed lines |
| The TypeScript linter was bypassed by about twenty trivial rewrites | No linter. The same rewrites are in the test suite and fail in the sandbox |
| The simulation passed with a law that was never evaluated, with zero seeds, or on the bundled demo | "Settled" belongs to the engine; the `not-vacuous` gate; no fallback; configuration values must be positive |
| A feature pull request could edit agent instructions and hooks | Hidden files and agent instructions are control files |
| A law file could be moved out of its folder unnoticed | Renames are disabled |
| "4/4 attacks blocked" counted attackers, not refusals | Built-in attackers appear in the permission matrix with the actual decision |
| Masking only looked at top-level keys | Deep, closed by default, with scrubbing of free text |
| Pull-request type was declared in the title | Computed from the diff |
| The verifier imported the change into the process holding the merge token | Sandbox, and a separate merge job |
| No production path | `createRuntime`, tested |
| Domain concepts in the kernel | The kernel knows principals, tenants and sensitivity levels only |
| The packed CLI crashed on start | The packed package is installed and exercised end to end |
| Three hand-written implementations drifting apart | One implementation |
