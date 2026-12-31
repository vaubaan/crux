# Working in this repository

This project is verified by Crux. Before you open a pull request, run:

    npx @vaubaan/crux check        # must be green
    npx @vaubaan/crux pr --base origin/main

`crux zone <file>` tells you what a change to a file requires.

| Zone | Files | What a change needs |
|---|---|---|
| pure | `src/actions/`, `src/domain/` | Nothing, if behavior is identical and every changed line ran in the simulation. Otherwise a review. |
| sim | `src/sim.py`, `src/clouds/*/fake.py`, `tests/` | A review. The constraint score may not drop. |
| edge | `src/clouds/*/adapter.py`, `src/surface/`, `src/main.py` | A review. The simulation does not see this code. |
| spec | `src/laws/`, `src/policy.py`, `src/app.py`, `src/clouds/*/contract.py` | A human decision. Do not edit these to make a check pass: ask. |
| control | `crux.config.json`, `.github/`, this file, manifests | A human decision. |

Rules that hold in `pure` code, enforced at run time, not by convention:

- no clock, randomness, network, files, `print`, or modules outside the short allowed list: use `ctx.now`, `ctx.seq`, effects and `ctx.log`;
- state is plain JSON (dicts, lists, strings, numbers, booleans, None);
- talk to the outside world only by returning effects declared in a cloud contract.

If a law looks wrong or is in your way, say so in the pull request. Never weaken it yourself.

Code in `edge` (adapters, handlers, `main.py`) reaches the logic only through `app`: importing an action or a fake from there fails the `contained` check.
