# Working in this repository

This project is verified by Crux. Before you open a pull request, run:

    npx crux check        # must be green
    npx crux pr --base origin/main

`crux zone <file>` tells you what a change to a file requires.

| Zone | Files | What a change needs |
|---|---|---|
| pure | `src/actions/`, `src/domain/` | Nothing, if behavior is identical and every changed line ran in the simulation. Otherwise a review. |
| sim | `src/sim.ts`, `src/clouds/*/fake.ts`, `tests/` | A review. The constraint score may not drop. |
| edge | `src/clouds/*/adapter.ts`, `src/surface/`, `src/main.ts` | A review. The simulation does not see this code. |
| spec | `src/laws/`, `src/policy.ts`, `src/app.ts`, `src/clouds/*/contract.ts` | A human decision. Do not edit these to make a check pass: ask. |
| control | `crux.config.json`, `.github/`, this file, manifests | A human decision. |

Rules that hold in `pure` code, enforced at run time, not by convention:

- no clock, randomness, timers, network, console, or Node built-ins: use `ctx.now`, `ctx.seq`, effects and `log`;
- state is plain JSON;
- talk to the outside world only by returning effects declared in a cloud contract.

If a law looks wrong or is in your way, say so in the pull request. Never weaken it yourself.

Code in `edge` (adapters, handlers, `main.ts`) reaches the logic only through `app`: importing an action or a fake from there fails the `contained` check.
