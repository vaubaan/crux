# 5 · Trust model and limits

[Home](../../README.md) · [1 Tour](./1-start.md) · [2 Adopt](./2-adopt.md) · [3 Concepts](./3-concepts.md) · [4 Reference](./4-reference.md) · **5 Trust** · [Français](../fr/5-trust.md)

A tool that decides what nobody reads has to be clear about what it knows. This page separates three things: what is enforced, what is measured, and what is not covered.

## Enforced: true by construction

| Property | How |
|---|---|
| Verified code has no network, clock, randomness, timers, environment, file writes or child processes | It runs in a child process with an empty environment. How the rest is taken away depends on the language: see the table below |
| Verified code cannot import adapters, undeclared packages, or files outside the project | Imports are resolved per zone inside the sandbox |
| A change cannot reclassify its own files | The zone map is read from the base commit |
| A change cannot merge itself | The verifying job has read-only permissions; merging happens in a separate job that never checks out the change |
| Moving a file out of a protected folder is visible | Rename detection is off: a move is a deletion plus an addition |
| Anonymous, cross-tenant and unverified-webhook callers are denied | The kernel refuses them before the policy runs |
| Logs do not carry unclassified or sensitive fields | Deep masking in the kernel, closed by default |
| A report cannot be forged by printing one | Reports are tagged with a random value only the orchestrator knows |
| Code outside the container does not call the logic directly | The `contained` gate reads the imports of edge and unclassified files |

Every row the tool enforces itself has a test; the merge separation is a property of the CI workflow. `tests/sandbox.test.ts` and `tests/polyglot.test.ts` are suites of evasions that a linter reading the syntax would miss.

### The same property, three strengths

| | How ambient authority is removed | Strength |
|---|---|---|
| Rust | The code is compiled to a WebAssembly module, and a module that imports anything is not loaded. There is no function to call for a clock, a file or a socket. `unsafe`, `println!`, `std::fs`, `std::time`, `std::net` and the like are also reported before the build, with file and line | Structural |
| TypeScript | Node's permission model for files and processes, an import hook that knows each file's zone and denies built-ins, replaced globals for clock, randomness, timers, network and console | Strong against shortcuts; see the residual risks |
| Python | A separate interpreter started in isolated mode with an empty environment. Imports are filtered by zone and by a list of allowed standard modules; clock, randomness, `print`, `open`, `eval` are tripwires; an audit hook refuses sockets, processes, native code and file writes | Stops shortcuts. Not a security boundary |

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
- **Concurrency.** The kernel has a single writer per state. Inside one process the runtime queues commands. Across processes, exclusion is the store's job: its `transact` must lock what it reads until it has written. A store that does not is outside the model, and the simulation will not tell you.

## Residual risks

**Tampering inside the sandbox.** Verified code shares a process with the simulation engine. It cannot reach the network, the disk or any credential, but code written to deceive could alter shared JavaScript objects so that the engine reports false results. Opportunistic shortcuts, which is what agents under pressure produce, are covered; a deliberate attack on the engine from inside is not. Such code would have to be in the diff, in the pure zone. Judging laws in a second process is the planned fix.

**Network.** Node's permission model is used here for files and processes. Network access is removed separately, by denying the modules that open sockets and by replacing the global functions that do.

**Python.** The Python sandbox lives inside the interpreter it restricts. Python is too introspective for that to hold against code written to escape: treat it as a guard against the shortcuts agents take, and run `crux pr` for Python projects in a job without secrets, as the starter workflow does. It uses named pipes and needs Linux or macOS.

**Rust builds.** Compiling a Rust project runs the build scripts and procedural macros of its dependencies, on the machine, before any sandbox exists. Crux does not contain that step. Manifests and lockfiles are control files, and the starter workflow builds in a job with no secrets and no write permission. Randomness needs a host function that does not exist in the module, so it cannot be obtained rather than being detected.

**Containment is read from imports.** The `contained` gate proves that no handler imports the logic directly. It does not prove that a handler calls the app at all, nor that it does not redo the work by hand. The share of lines per zone and the review of edge files are the cover for that.

**Operators are finite.** A score of 100% means every defect this tool knows how to inject was caught, not that the code is correct.
