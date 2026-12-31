# Working in this repository

This project is verified by Crux. Before you open a pull request, run:

    npx @vaubaan/crux check        # must be green
    npx @vaubaan/crux pr --base origin/main

`crux zone <file>` tells you what a change to a file requires.

| Zone | Files | What a change needs |
|---|---|---|
| pure | `src/actions/`, `src/domain/` | Nothing, if behavior is identical and every changed line ran in the simulation. Otherwise a review. |
| sim | `src/sim.rs`, `src/clouds/*/fake.rs`, `tests/` | A review. The constraint score may not drop. |
| edge | `src/clouds/*/adapter.rs`, `src/surface/`, `src/main.rs` | A review. The simulation does not see this code. |
| spec | `src/laws.rs`, `src/policy.rs`, `src/app.rs`, `src/clouds/*/contract.rs` | A human decision. Do not edit these to make a check pass: ask. |
| control | `crux.config.json`, `.github/`, this file, `Cargo.toml`, `Cargo.lock`, `build.rs` | A human decision. |

Rules that hold in `pure` code, enforced at run time, not by convention:

- no clock, randomness, network, files, threads, `println!` or `unsafe`: use `ctx.now`, `ctx.seq` and effects. The code is built to WebAssembly with no imports, so these are not available at all;
- state is a `serde` struct that round-trips through JSON; use `IndexMap`, not `HashMap`, so that order is stable;
- talk to the outside world only by returning effects declared in a cloud contract.

If a law looks wrong or is in your way, say so in the pull request. Never weaken it yourself.

Code in `edge` (adapters, `src/surface/`) reaches the logic only through `app`: importing an action or a fake from there fails the `contained` check.
