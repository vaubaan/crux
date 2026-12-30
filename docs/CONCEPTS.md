# Core Concepts — Two-Level Guide (Plain English + Theory & References)

> **How to read this guide:**
> - **Level 1 (always visible)** is written for any developer with 2 years of experience who has never opened an architecture textbook.
> - **Level 2 (click to expand `🎓 Theory & References`)** gives the formal computer-science or architecture concept, trade-offs, and primary references (papers, books, and engineering talks).

---

## 1. Fast "200 Bad Days" Stress Test

### The simple version
Instead of writing 200 mocked unit tests that break every time you rename a helper, Crux runs your **real** business code in memory against a fake internet driven by a single random number called a **seed** (`seed=1` to `seed=200`).

Each "bad day" throws real-world chaos at your app — duplicate Stripe webhooks, payment timeouts, out-of-order events, and hostile actors — and checks your plain-English business rules after every single step.
- **Ultra-fast**: no Docker, no Postgres, no real Stripe calls, no Chrome. **150 bad days (`2,700` steps + `236` injected faults)** finish in **~0.2 seconds**.
- **Never flaky**: same seed = **100% identical replay**. If `seed=4` catches a double-booking bug in CI, running `seed=4` on your laptop reproduces the exact crash every single time in 10 milliseconds.

```mermaid
flowchart LR
    subgraph TRAD["Traditional Mock & E2E Testing"]
        direction TB
        T1["Hand-written unit tests with 50 mocks"]
        T2["Tests pass even when real flows break"]
        T3["Flaky E2E in Docker + Chrome (25-45 min)"]
        T1 --> T2 --> T3
    end

    subgraph DST["Fast Bad-Day Stress Test (~0.2s in memory)"]
        direction TB
        D1["Pick a seed number (1..200)"]
        D2["Fire real actions + fake hackers + faults (timeouts, duplicate webhooks)"]
        D3["Run retry loop -> check all plain-English business rules"]
        D4["Bug found? Replay exact seed=N forever in 10 ms"]
        D1 --> D2 --> D3 --> D4
    end
```

<details>
<summary><strong>🎓 Theory & References: Deterministic Simulation Testing (Chaos DST) & Property-Based Testing</strong></summary>

In distributed systems engineering, this technique is **Deterministic Simulation Testing (DST)** combined with **Property-Based Testing (PBT)** and **Linearizability / Invariant Checking**.

- **Core property**: By removing all uncontrolled sources of nondeterminism (wall clocks, OS RNG, network sockets) from the state machine and driving all scheduling and fault injection from a single seeded PRNG (e.g., Mulberry32 / Xorshift), the entire distributed execution collapses into a pure deterministic function of `(initialState, seed)`.
- **Safety vs. Liveness invariants**: Safety laws (*"something bad never happens"*, e.g. `law_no_overselling`) are checked at every step; liveness laws (*"something good eventually happens"*, e.g. `law_paid_or_released`) are checked after deterministic quiescence / reconciliation.
- **Primary references**:
  - Will Wilson (FoundationDB), *"Testing Distributed Systems w/ Deterministic Simulation"*, Strange Loop 2014 — [YouTube talk](https://www.youtube.com/watch?v=4fFDFbi3toc) & [FoundationDB Simulation & Testing Docs](https://apple.github.io/foundationdb/testing.html).
  - TigerBeetle, *"VOPR — Viewstamped Operation Replication & Deterministic Simulation Testing"* — [tigerbeetle.com/blog](https://tigerbeetle.com/blog/) & [VOPR internals](https://github.com/tigerbeetle/tigerbeetle/blob/main/docs/internals/vopr.md).
  - Antithesis, *"Autonomous Deterministic Simulation Testing"* — [antithesis.com](https://antithesis.com/).
  - Koen Claessen & John Hughes (2000), *"QuickCheck: A Lightweight Tool for Random Testing of Haskell Programs"*, ICFP 2000.

</details>

---

## 2. Automatic "Did This Refactor Break Anything?" Check

### The simple version
Suppose an AI agent cleans up 600 lines of messy code in a `[REFACTOR]` PR. How can you trust it didn't subtly change behavior without reading all 600 lines?

Crux checks out `origin/main` in a clean temp folder and runs the **exact same 160 test actions** on both `main` and your PR branch — **never touching your real production database**. Instead, it runs on the **tiny in-memory fake world** created by `initState()` (just a ~20-line object in RAM):

```json
{
  "event": { "id": "event_1", "capacity": 2 },
  "tickets": { "t1": { "status": "confirmed" } },
  "payments": { "charges": { "t1": { "status": "paid" } } },
  "obligations": [],
  "notifications": { "events": [{ "event": "ticket.reserved" }] }
}
```

After every single step, Crux automatically hashes **every field of that tiny RAM object** (~0.05 ms, sorting keys alphabetically so nothing can be forgotten) and compares `main` vs. your PR:
- **0 differences found**: your refactor produces the exact same outcome and exact same in-memory world on every step → safe to **auto-merge with 0 minutes of human review**.
- **1+ difference found**: CI **blocks** the `[REFACTOR]` PR and prints the exact broken step (*"Before: `ticket.refund` → `refunded`, After: `ticket.refund` → `denied`"*).

```mermaid
flowchart LR
    MAIN["Commit A: origin/main (extracted cleanly via git archive)"]
    PR["Commit B: Your PR Branch (e.g. 600-line AI cleanup)"]

    G1["Run 160 actions on tiny in-memory fake world -> hash full RAM snapshot"]
    G2["Run exact same 160 actions on tiny in-memory fake world -> hash full RAM snapshot"]

    CMP{"Compare Every Step's Before/After Snapshot Hash"}
    EMPTY["0 Differences Found (Behavioral Diff == Empty)"]
    DRIFT["1+ Step Changed -> Print Exact Broken Transition"]

    MERGE["AUTO-MERGE [REFACTOR] (0 min Human Review)"]
    BLOCK["BLOCK [REFACTOR]: Fix bug or reclassify as [IMPL]"]

    MAIN --> G1 --> CMP
    PR --> G2 --> CMP
    CMP -->|"Identical"| EMPTY --> MERGE
    CMP -->|"Changed"| DRIFT --> BLOCK
```

<details>
<summary><strong>🎓 Theory & References: Observational Equivalence, Explicit-State Graph Diff & Canonical Serialization</strong></summary>

This gate implements a bounded **Observational Equivalence / Bisimulation check** over two finite labeled transition systems (LTS) extracted by deterministic Breadth-First Search (BFS) across commits:

- **Canonical State Fingerprinting**: Instead of hand-written `toString()` projections (which create blind spots whenever a new field is added), Crux recursively serializes the full state graph with lexicographically sorted keys, `-0` IEEE-754 normalization, and stable collection tagging (`canonicalFingerprint` / `canonical_fingerprint` / `canonical_debug_fingerprint`).
- **Behavioral Diff (`Diff == ∅`)**: Each commit produces a set of labeled edges $E = \{ (h(s), a, o, h(s')) \}$. Refactor safety is defined mechanically as symmetric set difference $E_{\text{PR}} \triangle E_{\text{base}} = \emptyset$.
- **Primary references**:
  - Robin Milner, *Communication and Concurrency* (Prentice Hall, 1989) — Bisimulation & Observational Equivalence.
  - Leslie Lamport, *Specifying Systems: The TLA+ Language and Tools for Hardware and Software Engineers* (Addison-Wesley, 2002) — [TLA+ Home](https://lamport.azurewebsites.net/tla/tla.html).
  - Gerard J. Holzmann, *The SPIN Model Checker* (Addison-Wesley, 2003) — Explicit-state space exploration & state hashing.
  - A. Rundgren, B. Jordan & S. Erdtman, *RFC 8785 — JSON Canonicalization Scheme (JCS)* (IETF, 2020) — [rfc-editor.org/rfc/rfc8785](https://www.rfc-editor.org/rfc/rfc8785).

</details>

---

## 3. Your App's Single Front Door (`src/app.*`)

### The simple version
`src/app.{ts,py,rs}` is one small ~50-line file where all pieces of your app meet. Think of it like **unskippable Express/Fastify middleware** built right into your app:
1. Every HTTP route, CLI command, or AI tool **must** call `app.dispatch(...)` — Crux's linter blocks any route that tries to sneak past it.
2. Every call automatically passes through **4 steps in order**: Permission Check → Pure Workflow → External API Call (real or fake) → Auto-Masking Emails & Secrets in Logs.
3. Because everything is wired in that one short file, the exact same `app` object powers production, the 0.2s stress test, the cross-commit diff, and the visual `crux-board.html` dashboard.

<details>
<summary><strong>🎓 Theory & References: Flat Composition Root, Pure DI & Functional Core / Imperative Shell</strong></summary>

Crux deliberately avoids reflection-based Inversion of Control (IoC) containers, decorators, and heavy effect-monad stacks in favor of a **Flat Composition Root** (*Pure DI*) combined with a **Command Dispatcher** and **Functional Core, Imperative Shell**:

- **Why Pure DI over magic containers**: Explicit constructor/object wiring makes the complete dependency graph statically visible to both humans and linters (`ARCH-010` + `ARCH-011`) in under 120 lines of code with zero runtime reflection overhead.
- **Single-source-of-truth introspection**: Because clouds, policies, syncs, laws, and widgets are registered as first-class data in `createCruxApp(...)`, verification tools (`verify`, `diff`, `board`) inspect the exact production wiring rather than drifting test fixtures.
- **Primary references**:
  - Mark Seemann & Steven van Deursen, *Dependency Injection Principles, Practices, and Patterns* (Manning, 2019) — *Composition Root* & *Pure DI* patterns.
  - Gary Bernhardt, *"Boundaries"* (SCNA 2012) — *Functional Core, Imperative Shell* — [destroyallsoftware.com/talks/boundaries](https://www.destroyallsoftware.com/talks/boundaries).
  - Encore, *"Application Model & Static Architecture Graphs"* — [encore.dev](https://encore.dev/).

</details>

---

## 4. The 6 Clearly Labeled Drawers (`src/*`)

### The simple version
Instead of letting every developer (or AI agent) invent a different folder structure, Crux uses **6 fixed folders** so every line of code has one obvious home:

```text
src/
├── app.{ts,py,rs}       # Front door (~50 lines): wires the 6 drawers together
├── platform/            # Secrets (.env reader) & safe redacted logger
├── clouds/              # External APIs (Stripe, Postgres, Video): schema + fake + real SDK
├── domain/              # Pure helpers & permission rules (no network, no Date.now)
├── syncs/               # Core workflows returning (newState, list of API calls to make)
├── laws/                # Short plain-English business rules that must never break
└── surface/             # HTTP routes, AI tools & zero-network UI widgets
```

Why keep `syncs/` and `domain/` free of `fetch()` and `Date.now()`? Because that is what makes the **0.2-second in-memory stress test** possible!

<details>
<summary><strong>🎓 Theory & References: Hexagonal Architecture (Ports & Adapters) & Architectural Fitness Functions</strong></summary>

The 6-folder layout is a strict, mechanically enforced **Normal Form** of **Hexagonal Architecture (Ports & Adapters)** backed by continuous **Architectural Fitness Functions**:

- **Strict Acyclic Dependency Graph (DAG)**: `surface -> app -> syncs -> domain` and `syncs -> clouds/*/contract`, while concrete `adapter`/`fake` implementations depend inward on `contract` and `platform`.
- **Why "Normal Form"**: Like database normalization eliminates update anomalies by assigning each fact one canonical place, Crux eliminates architectural entropy from AI agents by giving each concern (secrets, telemetry, contracts, pure state transitions, invariants, surfaces) exactly one legal zone verified at build time.
- **Primary references**:
  - Alistair Cockburn (2005), *"Hexagonal Architecture (Ports and Adapters)"* — [alistair.cockburn.us/hexagonal-architecture](https://alistair.cockburn.us/hexagonal-architecture/).
  - Neal Ford, Rebecca Parsons & Patrick Kua, *Building Evolutionary Architectures* (O'Reilly, 2nd ed., 2022) — *Automated Architectural Fitness Functions*.
  - Robert C. Martin, *Clean Architecture* (Prentice Hall, 2017) — *The Dependency Rule* & *Acyclic Dependencies Principle*.

</details>

---

## 5. The 12 Automated Safety Guardrails

### The simple version
Instead of dumb text searches that get fooled by comments, `crux lint` reads your real TypeScript, Python, or Rust code structure (the same way a compiler does) and checks **12 simple rules** in milliseconds.

When CI prints a code like `ARCH-009`, it is just a short log tag pointing to one of these 4 plain-English groups:

| Group | Plain-English Rule | CI Code | What It Prevents |
|---|---|---|---|
| **Secrets & Logs Safety** | **No Scattered Env Vars** | `ARCH-001` | Reading `process.env` / `os.environ` / `std::env::var` outside `platform/secrets.*` |
| | **No Raw `console.log` / `print`** | `ARCH-002` | Logging unredacted emails/tokens outside `platform/telemetry.*` |
| | **No Admin DB Keys in User Routes** | `ARCH-006` | Using `SERVICE_ROLE` keys outside `platform/secrets.*` & background reconcilers |
| **Fast Stress-Test Purity** | **Never Pass on 0 Files** | `ARCH-000` | Misconfigured CI paths scanning 0 files and silently turning green |
| | **No Real Clocks / Random in Core** | `ARCH-003` | Calling `Date.now()`, `Math.random()`, `uuid4()` in `syncs/` or `domain/` |
| | **No `fetch()` / SDKs in Core** | `ARCH-004` | Calling `fetch()`, `stripe`, `requests`, `reqwest` in `syncs/` or `domain/` |
| | **Keep Drawers Clean** | `ARCH-005` | Core logic importing adapters/fakes/secrets/UI; widgets importing backend code |
| **Privacy & Safe UI** | **Tag Every Field's Privacy** | `ARCH-007` | Declaring a cloud contract without `FIELD_CLASSIFICATIONS` (`public\|internal\|pii\|secret`) |
| | **Zero-Network Widgets + Text Mode** | `ARCH-008` | Shipping a widget without `allowedDomains` CSP and `hasTextFallback: true` |
| **Readable & Unskippable** | **Keep Business Laws Easy to Read** | `ARCH-009` | Bloated laws (`> 20` lines/fn, nesting `> 2`, cryptic regexes, `JSON.stringify` hacks) |
| | **No Sneaking Past `src/app.*`** | `ARCH-010` | Routes calling `syncs/` or `adapter` directly instead of `app.dispatch(...)` |
| | **Keep `src/app.*` Tiny** | `ARCH-011` | Dumping business logic, loops, regexes, or I/O into `src/app.*` (`> 120` code lines) |

<details>
<summary><strong>🎓 Theory & References: Static AST Analysis, Information-Flow Classification & Architectural Linting</strong></summary>

Crux's Gate 1a parses concrete **Abstract Syntax Trees (ASTs)** using the native TypeScript Compiler API (`typescript`), Python's stdlib `ast` module, and a comment/string-aware Rust lexical & block-nesting parser (`crux-rs-lint`, zero external crates).

- **Information-Flow Hygiene**: `ARCH-002` + `ARCH-007` + Stage 4 automatic redaction enforce a lightweight static/dynamic **Information-Flow Control (IFC)** lattice (`public < internal < pii < secret`) with fail-closed defaults (unknown keys default to `pii`).
- **Cognitive Complexity Bounds (`ARCH-009`, `ARCH-011`)**: Caps non-empty code lines and control-flow nesting depth exclusively on the human-reviewed surface (`laws/` and `app.*`) so AI agents cannot degrade readability into unreviewable procedural loops.
- **Primary references**:
  - Dorothy E. Denning & Peter J. Denning (1977), *"Certification of Programs for Secure Information Flow"*, Communications of the ACM 20(7).
  - TypeScript Compiler API — [github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API); Python `ast` — [docs.python.org/3/library/ast.html](https://docs.python.org/3/library/ast.html).
  - Prior art in architectural linting: **ArchUnit** ([archunit.org](https://www.archunit.org/)) and **dependency-cruiser** ([github.com/sverweij/dependency-cruiser](https://github.com/sverweij/dependency-cruiser)).

</details>

---

## 6. Stripe Timeouts & Safe Background Retries

### The simple version
When your backend calls Stripe and gets a network timeout after 10 seconds, **you don't know if Stripe actually charged the customer's card or dropped the request**.
- If you blindly retry without an idempotency key, you **double-charge the customer**.
- If you blindly mark the order failed, the customer **gets charged with no ticket**.

Crux handles this cleanly in 3 pieces:
1. Every external API adapter returns one of 3 explicit answers: `ok`, `rejected`, or **`ambiguous_timeout`**.
2. Important API calls (`critical` effects) save a pending task (`PendingObligation`) with a deterministic **`idempotencyKey`** (like `"charge:ticket_1"`).
3. A background **Reconciler** retries pending tasks with the exact same `idempotencyKey` until Stripe confirms the real state — and Crux's 0.2s stress test injects **both** outcomes (charged AND dropped) plus duplicate webhooks on every CI run.

<details>
<summary><strong>🎓 Theory & References: Transactional Outbox, Idempotency Keys & Level-Triggered Reconciliation</strong></summary>

This is the classic **Two Generals' Problem** applied to multi-cloud SaaS APIs, solved via the **Transactional Outbox**, **Idempotent Receivers**, and **Level-Triggered Reconciliation** (rather than brittle distributed two-phase commit):

- **Critical vs. Sink Effect Dichotomy**: Separating `critical` effects (persisted as `PendingObligation` with an idempotency key and convergence liveness law) from best-effort `sink` effects (analytics/notifications) ensures observability outages never block core business state.
- **Primary references**:
  - Brandur Leach (Stripe), *"Designing Robust and Predictable APIs with Idempotency"* — [stripe.com/blog/idempotency](https://stripe.com/blog/idempotency).
  - Pat Helland (2007), *"Life Beyond Distributed Transactions: an Apostate's Opinion"*, CIDR 2007.
  - Chris Richardson, *Microservices Patterns* (Manning, 2018) — [Transactional Outbox Pattern](https://microservices.io/patterns/data/transactional-outbox.html).
  - Kubernetes Documentation, *"Controllers & Reconciliation Loops"* — [kubernetes.io/docs/concepts/architecture/controller](https://kubernetes.io/docs/concepts/architecture/controller/).

</details>

---

## 7. The 5 PR Prefixes That Stop AI Agents From Cheating

### The simple version
If an AI agent hits a failing test or strict security rule, its natural instinct is to take the shortest path to green CI — by quietly loosening the rule or deleting the hard test in the same PR.

Crux stops this with **5 PR title prefixes** checked automatically in CI (`crux pr-check`):
- **`[LAW]`** — Only edits business rules, cloud privacy schemas, and legacy bug proofs *(mandatory human review)*.
- **`[PLATFORM]`** — Only edits secrets, logger, and permission rules *(mandatory human + security review)*.
- **`[IMPL]`** — Only edits app implementation, adapters, routes, and harness *(cannot touch rules, permissions, secrets, or schemas!)*.
- **`[REFACTOR]`** — Only edits internal code *(cannot touch rules, permissions, secrets, schemas, tests, OR harness! Auto-merges when `crux diff` proves 0 behavior change)*.
- **`[WIDGET]`** — Only edits stateless UI widgets.

<details>
<summary><strong>🎓 Theory & References: AI Reward Hacking, Specification Gaming & Goodhart's Law</strong></summary>

In AI alignment and agentic software engineering, an agent that modifies its own evaluation criteria to achieve a green signal is exhibiting **Reward Hacking** (or **Specification Gaming**).

- **Why `% line coverage` fails post-AI**: By **Goodhart's Law** (*"When a measure becomes a target, it ceases to be a good measure"*), coding agents trivially maximize line coverage with vacuous mocked tests.
- **Separation of Powers**: Partitioning write privileges across mutually exclusive PR contracts ensures the actor optimizing the implementation (`[IMPL]` / `[REFACTOR]`) never has write access to the specification (`laws/`, `policies.*`, `contract.*`) or oracle (`tests/`, `harness.*`).
- **Primary references**:
  - Dario Amodei, Chris Olah, Jacob Steinhardt, Paul Christiano, John Schulman & Dan Mané (2016), *"Concrete Problems in AI Safety"*, arXiv:1606.06565 — [arxiv.org/abs/1606.06565](https://arxiv.org/abs/1606.06565).
  - Victoria Krakovna et al. (DeepMind, 2020), *"Specification Gaming: The Flip Side of AI Ingenuity"* — [deepmind.google](https://deepmind.google/discover/blog/specification-gaming-the-flip-side-of-ai-ingenuity/).
  - Marilyn Strathern (1997), *"Improving Ratings: Audit in the British University System"*, *European Review* 5(3) — modern formulation of Goodhart's Law.

</details>

---

## 8. Built-In Suite of 7 Fake Hackers & Block-by-Default Permissions

### The simple version
Two classic AI mistakes in real apps:
1. Writing permissions like `if (user.role !== 'viewer') allow()` — accidentally letting a brand-new role or AI agent slip through.
2. Writing tests that only log in as the admin — so security checks pass simply because nobody ever tried to break them.

Crux enforces **Block Everything Unless Explicitly Allowed** (*default-deny*) on every call AND ships **7 built-in fake attackers** (`crossTenantAttacker`, `readOnlyViewer`, `unapprovedAgent`, `blankTokenAgent`, `wrongScopeAgent`, `unverifiedWebhook`, `wrongProviderWebhook`). If your stress test forgets to attack your app with all 4 hostile categories, **CI fails automatically even if every rule passed**.

<details>
<summary><strong>🎓 Theory & References: Fail-Safe Defaults, Zero-Trust Delegated Agents & Adversarial Coverage Audits</strong></summary>

Crux's authorization layer models callers via a closed discriminated union (`Principal = User | Agent | Webhook | System`) evaluated under **Fail-Safe Defaults** (*Default-Deny*) and **Least Privilege**:

- **Delegated AI Agent Safety**: Following OWASP's *Excessive Agency* mitigations, `actor: "agent"` principals carry explicit least-privilege `scopes` plus a non-empty, non-whitespace human `approvalToken` for destructive/financial actions (`ticket.refund`, `gdpr.anonymize`).
- **Non-Vacuous Security Verification**: `auditAdversarialCoverage` acts as a meta-oracle preventing *vacuous truth* (where $\forall x \in \emptyset,\, P(x)$ holds trivially because no hostile actions were generated).
- **Primary references**:
  - Jerome H. Saltzer & Michael D. Schroeder (1975), *"The Protection of Information in Computer Systems"*, Proceedings of the IEEE 63(9) — *Fail-Safe Defaults* & *Least Privilege*.
  - AWS Cedar Policy Language — [cedarpolicy.com](https://www.cedarpolicy.com/) (default-deny, formally analyzable policy-as-code).
  - OWASP Top 10 for LLM Applications — *LLM06: Excessive Agency* — [genai.owasp.org](https://genai.owasp.org/).

</details>

---

## 9. Automatic Edge-Case Finder

### The simple version
When you write a ticket-booking feature, you naturally think about the happy path (*reserve → payment succeeds → confirmed*). You rarely think about weird race conditions until a real customer hits them in production.

Running `crux elicit` walks your app's simulated scenarios and automatically prints 2–3 crisp business questions about tricky order-of-events cases — for example:
- *"What should happen if a `ticket.refund` arrives while the payment is still timed out?"*
- *"What if a delayed `webhook.payment(succeeded)` arrives AFTER the ticket was already refunded?"*

Humans decide once, and the decision becomes a permanent plain-English rule in `src/laws/`.

<details>
<summary><strong>🎓 Theory & References: State-Space Exploration, Scenario Elicitation & Counterexample-Guided Refinement</strong></summary>

`crux elicit` performs **domain-agnostic trace mining** over the explored deterministic state graph to surface high-entropy, multi-step interleavings (fault recoveries, concurrent state transitions, denied-to-applied boundaries) as human-readable specification questions.

- Rather than claiming an LLM can synthesize a 100% complete specification upfront, Crux treats specification as an **iterative human-in-the-loop refinement loop** where counterexamples and under-constrained interleavings become new invariants in `src/laws/`.
- **Primary references**:
  - Daniel Jackson, *Software Abstractions: Logic, Language, and Analysis* (MIT Press, 2nd ed., 2012) — Small-scope state exploration & Alloy Analyzer ([alloytools.org](https://alloytools.org/)).
  - Edmund Clarke, Orna Grumberg, Somesh Jha, Yuan Lu & Helmut Veith (2000), *"Counterexample-Guided Abstraction Refinement (CEGAR)"*, CAV 2000.
  - Andreas Zeller, Rahul Gopinath, Marcel Böhme, Gordon Fraser & Christian Holler, *The Fuzzing Book* — [fuzzingbook.org](https://www.fuzzingbook.org/).

</details>

---

## 10. Zero-Network UI Widgets & Migrating One Feature at a Time

### The simple version
- **Safe AI-Ready UI Widgets**: In the AI era, users trigger your app from chat/CLI assistants (via MCP) as well as web browsers. Crux keeps UI widgets stateless, forces them to list every external domain they are allowed to talk to (usually `allowedDomains: []` — zero external requests!), and requires a plain-text fallback so terminal and LLM clients always work.
- **Migrate One Feature at a Time (No Big Rewrite)**: Never rewrite a live app from scratch. Create one small `src/crux/` folder inside your existing repo, tell `crux lint` to check only `src/crux/`, migrate **one painful flow** (like Stripe webhooks) with a read-only shadow test proving existing bugs, and expand flow by flow until the old spaghetti disappears.

<details>
<summary><strong>🎓 Theory & References: Model Context Protocol (MCP), Content Security Policy (CSP) & Strangler Fig Pattern</strong></summary>

- **Headless Surface + Capability-Bounded Widgets**: Separating typed command tools (`surface/mcp_handler.*`) from sandboxed `ui://` widget projections enforces **Principle of Least Authority (POLA)** on frontend components via explicit **W3C Content Security Policy (`allowedDomains`)** and graceful degradation (`hasTextFallback: true`).
- **Incremental Legacy Modernization**: Scoping Gate 1a via `--src-dir src/crux --exclude legacy/` operationalizes Martin Fowler's **Strangler Fig Application** pattern with zero production downtime.
- **Primary references**:
  - Model Context Protocol (MCP) Specification — [modelcontextprotocol.io](https://modelcontextprotocol.io/).
  - W3C, *Content Security Policy Level 3 (CSP3)* — [w3.org/TR/CSP3](https://www.w3.org/TR/CSP3/).
  - Martin Fowler (2004), *"Strangler Fig Application"* — [martinfowler.com/bliki/StranglerFigApplication.html](https://martinfowler.com/bliki/StranglerFigApplication.html).

</details>
