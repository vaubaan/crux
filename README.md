# Crux

**English** · [Français](./README.fr.md)

> Measured trust for code written by AI agents.

When agents write most of the code, two things break: nobody can read every pull request, and a green CI stops meaning much, because the agent that wrote the code also wrote the tests. Crux answers one question for every change — **who needs to look at this, and why?** — from evidence it produces itself.

![Every file has a zone. The zone decides who looks at a change.](./docs/assets/en/01-zones.svg)

## Try it in two minutes

The verifier needs Node 22.15 or newer, whatever the language of your project.

```bash
npm install --save-dev @vaubaan/crux
npx crux init shop && cd shop     # TypeScript; or --stack python, --stack rust
npx crux check
```

```text
  ok   loads          6 actions, 10 laws, 2 clouds
  ok   laws           150 runs, 6064 steps, 299 injected faults, no law broken
  ok   pure           no clock, randomness, network, timer or console use
  ok   deterministic  replaying a seed gives the same run
  ok   not-vacuous    every law was evaluated and every action succeeded at least once
  ok   coverage       100% of pure statements ran (64/64), minimum 80%
  ok   score          constraint score 82%, minimum 60% (59 caught, 13 not caught, 4 without effect)
  ok   contained      no code outside the container reaches the logic directly; source lines: 36% verified, 58% rules and simulation, 6% edge, 0% outside every zone
```

Then make a change and ask for a verdict:

```bash
git init -q -b main && git add -A && git commit -qm base
# ...edit something in src/actions/...
npx crux pr --base main
```

```text
Verdict: AUTO   (base cbfca5f9c0cd, rules from base, 7805 ms)
  - Behavior is identical to the base on 150 runs and every changed line ran.
  score 82% (base 82%) · coverage 100% · behavior identical · changed lines run 2/2
  report: crux-out/report.html
```

The [ten-minute tour](./docs/en/1-start.md) walks through all four verdicts.

## What you get

### 1. A verdict for every change, with its reasons

You do not label pull requests and nobody decides by hand what is "just a refactor". Crux reads the diff, runs the base and the change side by side, and tells you which of four things applies.

![What happens when you run crux pr](./docs/assets/en/02-pr-pipeline.svg)

### 2. A number that says whether your laws mean anything

A simulation that passes proves little if the laws are weak. Crux injects small defects into your code and counts how many a law catches. Each defect that changes behavior without breaking a law becomes a concrete question:

```text
[0011d28b] src/actions/erase.ts:10
    ticket.buyerId === input.buyerId
  If condition is forced to true:
    run 2, step 26: user:olivia erase b2 -> erased
    instead of: user:olivia erase b2 -> erased
    state.tickets.t1.buyerEmail: "alice@example.com" became absent
    state.tickets.t3.buyerEmail: "carol@example.com" became absent
    state.tickets.t4.buyerEmail: "alice@example.com" became absent
  No law objects. Add a law, or accept it in crux.config.json ("accept").
```

Erasing one buyer wiped the e-mails of two others, and nothing you wrote forbids it. That is the kind of review a person is good at.

![The constraint score](./docs/assets/en/03-constraint-score.svg)

### 3. Verified code that cannot reach outside

Rules such as "no network call in business logic" are not checked by pattern matching. The code runs in a process that has no network, no clock, no environment and no write access, and where imports are resolved by zone.

![Capabilities are removed, not linted](./docs/assets/en/05-sandbox.svg)

### 4. A check that production goes through the verified code

Verified logic is worth nothing if a handler calls it directly, or does the work itself. Crux reads the imports of the code it does not simulate, and reports how much of the code lives where.

![The app is the only door](./docs/assets/en/08-contained.svg)

## TypeScript, Python or Rust

One engine judges every project. Your code and the kernel it goes through stay in your language, with your usual tooling.

![One engine, three languages](./docs/assets/en/07-languages.svg)

| | TypeScript | Python | Rust |
|---|---|---|---|
| Start | `crux init shop` | `crux init shop --stack python` | `crux init shop --stack rust` |
| You also need | — | Python 3.10 or newer | cargo, and `rustup target add wasm32-unknown-unknown` |
| Library | `@vaubaan/crux` (npm) | `vaubaan-crux`, shipped in the npm package under [`python/`](./python) | `vaubaan-crux`, shipped in the npm package under [`rust/crux`](./rust/crux) |
| Example | [`examples/ticket-box`](./examples/ticket-box) | [`examples/ticket-box-python`](./examples/ticket-box-python) | [`examples/ticket-box-rust`](./examples/ticket-box-rust) |

The three examples are the same application, and the test suite checks that they behave identically on the same 150 seeds.

<details>
<summary><strong>How the simulation works</strong></summary>

Your real actions and your real policy run against small in-memory models of your providers. The engine loses requests, loses replies, duplicates and reorders them. A seed drives every choice, so a failure replays exactly.

![One simulated step](./docs/assets/en/04-simulation.svg)

</details>

<details>
<summary><strong>What Crux does not do</strong></summary>

- **It samples, it does not prove.** "Identical behavior" means identical on the runs that were executed, with every changed line covered. It is strong evidence, not a mathematical proof.
- **It does not test your adapters.** Code that talks to real services is always reviewed. Keeping a fake faithful to the real service is your job.
- **The three languages are not contained equally.** Rust code becomes a WebAssembly module that cannot call anything. TypeScript runs under Node's permission model. Python runs in an interpreter-level sandbox: it stops shortcuts, but it is not a security boundary, and it needs Linux or macOS.
- **It does not see logic rewritten outside the container.** The `contained` check reads imports. A handler that reimplements a rule instead of calling the app is caught by review and by the share of lines, not by the tool.
- **The sandbox limits what code can reach, not what it can compute.** Code inside it has no credentials and cannot leave, but it shares a process with the simulation engine. See the [trust model](./docs/en/5-trust.md).

</details>

## Documentation

| If you want to… | Read | Time |
|---|---|---|
| See it work on an example | [1 · Ten-minute tour](./docs/en/1-start.md) | 10 min |
| Put it in an existing repository | [2 · Adopting Crux](./docs/en/2-adopt.md) | 15 min |
| Understand the ideas | [3 · Concepts](./docs/en/3-concepts.md) | 15 min |
| Look something up | [4 · Reference](./docs/en/4-reference.md) | — |
| Know what to rely on | [5 · Trust model and limits](./docs/en/5-trust.md) | 10 min |

## Status

Version 0.3.0: an experiment. The verifier is on npm as `@vaubaan/crux`, and it carries the Python package and the Rust crate, which are not on PyPI or crates.io yet. The figures are generated by `npm run docs:figures`.
