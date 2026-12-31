# Crux v2

**English** · [Français](./README.fr.md)

> Measured trust for code written by AI agents.

When agents write most of the code, two things break: nobody can read every pull request, and a green CI stops meaning much, because the agent that wrote the code also wrote the tests. Crux v2 answers one question for every change — **who needs to look at this, and why?** — from evidence it produces itself.

![Every file has a zone. The zone decides who looks at a change.](./docs/assets/en/01-zones.svg)

## Try it in two minutes

Needs Node 22.15 or newer. The package is not published to npm yet: build it from this repository (`npm install && npm run build && npm pack`) and install the resulting `.tgz`.

```bash
npm install --save-dev @vaubaan/crux
npx crux init shop && cd shop
npx crux check
```

```text
  ok   loads          6 actions, 9 laws, 2 clouds
  ok   laws           150 runs, 6057 steps, 306 injected faults, no law broken
  ok   pure           no clock, randomness, network, timer or console use
  ok   deterministic  replaying a seed gives the same run
  ok   not-vacuous    every law was evaluated and every action succeeded at least once
  ok   coverage       100% of pure statements ran (64/64), minimum 80%
  ok   score          constraint score 79%, minimum 60% (57 caught, 15 not caught, 4 without effect)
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
  score 79% (base 79%) · coverage 100% · behavior identical · changed lines run 2/2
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

<details>
<summary><strong>How the simulation works</strong></summary>

Your real actions and your real policy run against small in-memory models of your providers. The engine loses requests, loses replies, duplicates and reorders them. A seed drives every choice, so a failure replays exactly.

![One simulated step](./docs/assets/en/04-simulation.svg)

</details>

<details>
<summary><strong>What Crux v2 does not do</strong></summary>

- **It samples, it does not prove.** "Identical behavior" means identical on the runs that were executed, with every changed line covered. It is strong evidence, not a mathematical proof.
- **It does not test your adapters.** Code that talks to real services is always reviewed. Keeping a fake faithful to the real service is your job.
- **It is TypeScript only.** The v1 Python and Rust ports are not carried over.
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

Version 4.0.0-alpha.0, a prototype. It replaces Crux v1 (the 3.x line, with its Python and Rust ports), which remains in the git history up to commit `4749a81`. The figures are generated by `npm run docs:figures`.
