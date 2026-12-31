# AGENTS.md

This repository is Crux (`@vaubaan/crux`, command `crux`): a verifier written in TypeScript (Node 22.15 or newer) for projects in TypeScript, Python or Rust. It is an experiment: nothing is released yet.

- `npm install`, then `npm test` (build, Rust instrumenter, typecheck of the example, test suite). It must pass before you propose a change. Python and Rust tests are skipped when `python3` or `cargo` is missing; install them (`rustup target add wasm32-unknown-unknown`) before touching `python/`, `rust/` or `src/verify/`.
- `src/core/` is the TypeScript kernel and runtime, `src/sim/` the simulation engine (one implementation, for every language), `src/verify/` the sandbox, mutation, containment, verdict and report, `src/cli.ts` the command line.
- `python/crux/` and `rust/crux/` are the kernel and runtime for Python and Rust. `python/verifier/` and `rust/crux-instrument/` are the verifier's own code for those languages. A change to one kernel must be made in the three: `tests/polyglot.test.ts` fails when they drift.
- `examples/ticket-box/`, `examples/ticket-box-python/` and `examples/ticket-box-rust/` are the same application, and the templates copied by `crux init --stack`. Check them with `npm run check:examples`.
- Documentation lives in `README.md`, `README.fr.md` and `docs/{en,fr}/`. Keep both languages in step. Figures are generated: edit `docs/figures.mjs`, then run `npm run docs:figures`; never edit the SVG files by hand.
- Quote tool output in the docs only after running the tool.
- Release to npm: bump `version` in `package.json`, merge to `main`, then a maintainer pushes the tag `npm-crux-v<version>`. `.github/workflows/publish-npm.yml` tests, runs `scripts/smoke.sh` and stages the tarball; a maintainer approves it on npm with a second factor. Never publish from an agent session, and never add an npm token.
