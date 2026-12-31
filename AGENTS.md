# AGENTS.md

This repository is Crux v2 (`@vaubaan/crux`, command `crux`): TypeScript, Node 22.15 or newer.

- `npm install`, then `npm test` (build, typecheck of the example, test suite). It must pass before you propose a change.
- `src/core/` is the kernel and runtime, `src/sim/` the simulation engine, `src/verify/` the sandbox, mutation, verdict and report, `src/cli.ts` the command line.
- `examples/ticket-box/` is both the reference application and the template copied by `crux init`. Check it with `npm run check:example`.
- Documentation lives in `README.md`, `README.fr.md` and `docs/{en,fr}/`. Keep both languages in step. Figures are generated: edit `docs/figures.mjs`, then run `npm run docs:figures`; never edit the SVG files by hand.
- Quote tool output in the docs only after running the tool.
