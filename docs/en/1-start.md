# 1 · Ten-minute tour

[Home](../../README.md) · **1 Tour** · [2 Adopt](./2-adopt.md) · [3 Concepts](./3-concepts.md) · [4 Reference](./4-reference.md) · [5 Trust](./5-trust.md) · [Français](../fr/1-start.md)

You will create a small ticket office, watch Crux check it, answer one of its questions, and see the four verdicts. Nothing here needs an account or a network service.

## Step 1 — Create the project

```bash
npm install --save-dev @vaubaan/crux
npx crux init shop && cd shop
git init -q -b main && git add -A && git commit -qm base
```

You get a working application of about 500 lines:

| Folder | What is in it | Zone |
|---|---|---|
| `src/laws/` | Nine sentences that must stay true, each with a short check | spec |
| `src/policy.ts` | Who may do what | spec |
| `src/app.ts` | The wiring, on one page | spec |
| `src/actions/`, `src/domain/` | The logic: reserve, pay, refund, forget a buyer | pure |
| `src/clouds/*/contract.ts` | What may be sent to each provider | spec |
| `src/clouds/*/fake.ts`, `src/sim.ts` | In-memory providers and the scenarios | sim |
| `src/clouds/*/adapter.ts`, `src/main.ts` | The real provider call and production wiring | edge |

Open `src/laws/tickets.ts` first. It is the part meant for people.

<details>
<summary><strong>In Python or Rust</strong></summary>

Add `--stack python` or `--stack rust` to `crux init`. You get the same application with the same folders: `src/laws/tickets.py`, `src/actions/reserve.py`, or `src/laws.rs`, `src/actions/reserve.rs`. Every command of this tour is the same. The numbers differ a little, because each language is instrumented statement by statement in its own syntax:

| | Coverage | Constraint score | Open questions |
|---|---|---|---|
| TypeScript | 100% (64/64) | 82% | 13 |
| Python | 98% (56/57) | 87% | 10 |
| Rust | 90% (76/84) | 83% | 11 |

Python needs `python3` on the PATH. Rust needs cargo and the `wasm32-unknown-unknown` target; the first check compiles the project and takes longer.

</details>

## Step 2 — Check it

```bash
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

Eight gates, each a yes or a no. The last two are the interesting ones: `score` says whether your laws constrain the code, and `contained` says whether the rest of the code goes through it.

## Step 3 — Read the questions

```bash
npx crux questions
```

Crux broke the code 76 times. 59 times a law noticed. 13 times the behavior changed and no law said anything. Each of those is printed with the exact run where it happened:

```text
[c48616d7] src/actions/payment.ts:62
    [{ event: 'refund_started', ticketId: ticket.id }]
  If the list becomes empty:
    run 1, step 18: user:olivia refund t4 -> refund_started
    instead of: user:olivia refund t4 -> refund_started
    logs.1: {"event":"refund_started","ticketId":... became absent
  No law objects. Add a law, or accept it in crux.config.json ("accept").
```

In words: if the code stopped logging refunds, nothing would complain. Is that acceptable? For a payment system, probably not.

## Step 4 — Answer one question with a law

Add this to the list in `src/laws/tickets.ts`:

```ts
defineLaw<BoxOffice>({
  id: 'refunds-leave-a-trace',
  statement: 'Every refund we start is written to the log.',
  when: 'always',
  check: (world) => {
    const last = world.last;
    if (last?.outcome !== 'refund_started') return true;
    const logged = world.logs.some((r) => r.event === 'refund_started' && r.ticketId === last.input.ticketId);
    return logged || `refund of ${String(last.input.ticketId)} was not logged`;
  },
}),
```

```bash
npx crux pr --base main
```

```text
Verdict: HUMAN   (base cbfca5f9c0cd, rules from base, 7933 ms)
  - 1 changed file(s) define laws, permissions, contracts or wiring (spec zone): a human decides.
  score 83% (base 82%) · coverage 100% · behavior identical · changed lines run 0/0
```

The score went from 82% to 83%, and the verdict is **human**: a law changed, so a person approves it. Commit it (`git commit -am "law: refunds leave a trace"`) and continue.

<details>
<summary><strong>Some questions deserve "yes, that is fine"</strong></summary>

One survivor is the venue capacity changing from 2 to 3. No law says the capacity is 2, and none should: it is a starting value. Accept it once in `crux.config.json`, with the reason:

```json
"accept": [{ "mutant": "36caf295", "why": "Initial capacity is data, not behavior." }]
```

Accepted questions leave the score and are listed separately in the report. The configuration file is in the control zone, so accepting is a human decision too.

</details>

## Step 5 — See the four verdicts

Try each change, run `npx crux pr --base main`, then undo it with `git checkout .`.

| Change | Verdict | Why |
|---|---|---|
| In `src/actions/reserve.ts`, store `seatsTaken(office) >= office.capacity` in a variable before the `if` | **auto** | Same behavior on 150 runs, every changed line ran |
| In the same file, rename the outcome `'duplicate'` to `'already_reserved'` | **human** | Behavior changed, and a law that relied on that word now catches less |
| In `src/clouds/payments/adapter.ts`, change `'POST'` to `'PUT'` | **review** | The simulation cannot see adapters |
| In `src/actions/reserve.ts`, change `>=` to `>` | **blocked** | The law "we never hold more seats than the venue has" breaks |
| In `src/sim.ts`, remove personas from the refund scenarios | **blocked** | Defects the laws caught on the base are no longer caught, and the simulation was edited in the same change |
| Add `Date.now()` anywhere in `src/actions/` | **blocked** | `Date.now() reads the wall clock at src/actions/reserve.ts:16` |
| Create `src/surface/http.ts` with `import { reserve } from '../actions/reserve.js'` | **blocked** | `src/surface/http.ts imports src/actions/reserve.ts (pure)`: a handler must go through the app |

Open `crux-out/report.html` after any of them (add `--lang fr` for French). It is the one page a reviewer reads instead of the diff.

## Step 6 — Break it for real

Delete the retry job: in `src/sim.ts`, replace the `settle` line with `settle: () => []`. Run `npx crux check`:

```text
  FAIL laws           116 of 150 runs broke a law. First: [nothing-left-hanging] ticket t2 is still pending (seed 1, step 27)
```

The engine made the payment provider answer an error, nothing retried, and a ticket stayed pending forever. That is a production incident found in a few seconds without a network.

## Where next

- To use this on your own code: [2 · Adopting Crux](./2-adopt.md)
- To understand why it works: [3 · Concepts](./3-concepts.md)
