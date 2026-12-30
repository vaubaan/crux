# Core Concepts Explained in Plain English

> **No PhD required.** `@vaubaan/crux` borrows a few powerful ideas from distributed systems, compilers, and security engineering. This guide explains every single one in plain English — what problem it solves, how it works under the hood, and how you see it in action inside `examples/*/ticket-box`.

---

## 1. Chaos DST (Deterministic Simulation Testing)

### In one sentence
Instead of writing 200 brittle unit tests with hand-crafted mocks, you run your **real business code** in memory against a simulated network controlled by a single random seed (`seed=42`), actively injecting real-world failures (duplicate webhooks, timeouts, out-of-order events, hostile actors) and checking your business laws after every step.

### Where the idea comes from
Deterministic Simulation Testing (DST) was pioneered by **FoundationDB** (Apple) and **TigerBeetle** to test distributed databases where subtle race conditions only happen once in 10,000 requests. Crux brings the exact same technique to everyday multi-cloud apps (Stripe, Postgres, Video hosts, Analytics, AI agents) in TypeScript, Python, and Rust.

### Why "Deterministic" is the magic word
Normal chaos testing in staging is flaky: a bug fails once at 2 a.m. and vanishes when you re-run the test. In **Deterministic** Simulation Testing:
- Your core code (`src/syncs/` and `src/domain/`) is forbidden from calling real clocks (`Date.now()`), real randomness (`Math.random()`), or real networks (`fetch()`).
- The simulator drives **everything** — which action runs next, which webhook gets delivered twice, which payment call times out — from one single integer seed (`seed=4`).
- **Result**: if `seed=4` breaks a business law (for example, `law_no_overselling` in `ticket-box`), re-running `seed=4` on your laptop or in CI reproduces the **exact same bug sequence 100% of the time in 10 milliseconds**.

```mermaid
flowchart LR
    subgraph TRAD["Traditional Unit & E2E Testing"]
        direction TB
        T1["Hand-written unit tests with 50 mocks"]
        T2["Tests pass even when real flows break"]
        T3["Flaky E2E in Docker + browser (25-45 min)"]
        T1 --> T2 --> T3
    end

    subgraph DST["Chaos DST in @vaubaan/crux (~50-500 ms in memory)"]
        direction TB
        D1["Pick deterministic seed (1..200)"]
        D2["Fire real actions + hostile actors + faults (duplicate webhook, timeout)"]
        D3["Run reconciler -> assert all plain-English Laws hold"]
        D4["Failure? Replay exact seed=N forever in 10 ms"]
        D1 --> D2 --> D3 --> D4
    end
```

### How it makes CI 10×–100× faster
Because no Docker containers, databases, external sandboxes, or headless browsers boot during DST, running **150 seeds × 18 steps = 2,700 simulated multi-cloud transitions with 236 injected faults** completes in **under 1 second** inside a single Node, Python, or Rust process.

---

## 2. AST Guardrails (Why Not Simple Text Search or ESLint Ignores?)

### In one sentence
An **AST (Abstract Syntax Tree)** is the structured grammar tree a compiler builds when it reads your code. Crux inspects that real syntax tree (not fragile text/regex search) to enforce 12 architectural guardrails across TypeScript, Python, and Rust.

### Why it matters
- A naive `grep "console.log"` check triggers false positives on comments or documentation strings, and misses sneaky rewrites.
- By parsing the real AST (TypeScript Compiler API, Python stdlib `ast`, and Crux's Rust comment/string-aware lexical parser), Crux verifies **real imports, real function calls, real nesting depth, and real non-empty code line counts** — accurately and in milliseconds.

### The 12 Guardrails in Plain English (with CI Codes)

When CI prints a code like `ARCH-009`, it is just a compact log ID for a plain-English architectural rule grouped into 4 families:

| Family | Plain-English Guardrail | CI Code | What It Prevents |
|---|---|---|---|
| **Secrets & Logs Safety** | **No Scattered Env Vars** | `ARCH-001` | Reading `process.env` / `os.environ` / `std::env::var` outside `platform/secrets.*` |
| | **No Raw Console/Print Logs** | `ARCH-002` | Calling `console.log`, `print()`, or `println!` anywhere outside `platform/telemetry.*` (stops accidental PII leaks) |
| | **No Privileged DB Keys in User Code** | `ARCH-006` | Using `SERVICE_ROLE` / admin keys outside `platform/secrets.*` and system reconciler workers |
| **Determinism & Clean Layers** | **Fail-Closed Scan** | `ARCH-000` | Misconfigured CI paths matching `0` files and silently turning green |
| | **No Real Clocks or Randomness in Core** | `ARCH-003` | Calling `Date.now()`, `Math.random()`, or `randomUUID()` inside `syncs/` or `domain/` (keeps DST 100% reproducible) |
| | **No Direct Network or SDKs in Core** | `ARCH-004` | Calling `fetch()`, `stripe`, `requests`, or `reqwest` inside `syncs/` or `domain/` |
| | **Strict Layer Direction (Import DAG)** | `ARCH-005` | Core logic importing concrete adapters, fakes, secrets, or UI; widgets importing server logic |
| **Data Privacy & Headless UI** | **Mandatory Field Privacy Tags** | `ARCH-007` | Declaring a cloud contract without `FIELD_CLASSIFICATIONS` (`public \| internal \| pii \| secret`) |
| | **Zero-Network Widgets + Text Fallback** | `ARCH-008` | Shipping an MCP widget without explicit `allowedDomains` CSP and `hasTextFallback: true` |
| **Anti-Spaghetti & Reviewability** | **Readable Plain-English Laws** | `ARCH-009` | AI agents writing bloated laws (`> 20` lines/fn, nesting `> 2`, magic regexes, or `JSON.stringify` hacks) |
| | **No Bypassing the App Container** | `ARCH-010` | Routes or MCP tools calling `syncs/` or cloud `adapter` directly instead of `app.dispatch(...)` |
| | **Thin Wiring-Only App Entrypoint** | `ARCH-011` | AI agents dumping business logic, fakes, loops, regexes, or I/O into `src/app.*` (`> 120` code lines) |

---

## 3. Flat Composition Root & Command Dispatcher (vs. Magic DI)

### In one sentence
A **Composition Root** is the single place where all pieces of an application are wired together. Crux uses a tiny, explicit ~50-line file (`src/app.{ts,py,rs}`) with **zero magic** — no decorators, no reflection, no dependency-injection containers, and no monad frameworks.

### Why Crux avoids heavy DI frameworks
Frameworks with implicit reflection or auto-wiring hide how requests reach business logic, making it easy for AI agents to add a sneaky shortcut route that skips authorization or redaction.

With `createCruxApp(...)` + guardrail `No Bypassing the App Container (ARCH-010)`:
1. Every HTTP route, CLI command, or MCP tool **must** call `app.dispatch(ctx, command, state)`.
2. `app.dispatch` **always** runs the same 4-stage pipeline:
   - **Stage 1 — Policy Gate** (default-deny authorization *before* any business code runs),
   - **Stage 2 — Pure Sync** (deterministic state transition returning typed effects),
   - **Stage 3 — Scoped Cloud Effects** (rejects undeclared clouds; scrubs sink payloads),
   - **Stage 4 — Automatic Redaction** (masks `pii` and `secret` fields automatically in telemetry).
3. Guardrail `Thin Wiring-Only App Entrypoint (ARCH-011)` ensures `src/app.*` stays a short, crystal-clear table of contents (~50 lines) that any human can audit in 20 seconds.

---

## 4. 6-Folder Normal Form (Hexagonal Architecture Built for AI)

### In one sentence
**Hexagonal Architecture** (also called *Ports & Adapters*) separates pure business logic from external databases, APIs, and UIs. Crux's **6-Folder Normal Form** locks that idea into one exact, machine-verified directory layout so neither humans nor LLMs can improvise spaghetti structure.

```text
src/
├── app.{ts,py,rs}       # Thin wiring manifest (the front door)
├── platform/            # Secrets & structured redacted telemetry (the ONLY place for env/logs)
├── clouds/              # External partners: contract (schema) + fake (DST) + adapter (real SDK)
├── domain/              # Pure business rules + default-deny authorization policies
├── syncs/               # Pure state transitions emitting typed Cloud Effects
├── laws/                # Short, plain-English invariants checked by Chaos DST
└── surface/             # Thin HTTP/MCP handlers + zero-network UI widgets
```

**Why "Normal Form"?** Just like database normalization gives every piece of data one canonical home, every line of code in a Crux repo has exactly one legal folder — enforced at build time.

---

## 5. Ambiguous Timeouts (`CallOutcome`) & Idempotent Reconciliation

### In one sentence
When your server calls Stripe or another external API and gets a network timeout after 10 seconds, you **do not know** whether the partner actually charged the credit card or dropped the request before processing it.

### How Crux solves it mechanically
1. Every cloud adapter must return an exhaustive 3-way `CallOutcome`:
   - `ok` (definitely succeeded),
   - `rejected` (definitely failed — safe to tell the user),
   - **`ambiguous_timeout`** (unknown! Partner may or may not have committed).
2. Critical cross-cloud actions open a tracked **`PendingObligation`** carrying a deterministic **`idempotencyKey`** (for example, `charge:ticket_1`).
3. A **Reconciler** retries unsettled obligations with the same `idempotencyKey` until the partner confirms the final outcome — never double-charging, never leaving a customer paid without a ticket.
4. Chaos DST tests **both** halves of `ambiguous_timeout` automatically (`partner_committed` and `partner_dropped`) plus `duplicate_webhook(2x)` on every CI run.

---

## 6. Cross-Commit Behavioral Diff (`∅`) & Canonical State Fingerprints

### In one sentence
Crux automatically runs the **exact same deterministic scenarios** against `origin/main` and against your PR branch, hashes the entire application state after every step, and compares the two transition graphs to **mathematically prove** whether a commit changed any observable behavior.

```mermaid
flowchart LR
    MAIN["Commit A: origin/main (extracted cleanly via git archive)"]
    PR["Commit B: Your PR Branch (e.g. 600-line AI refactor)"]

    G1["Explore 160 deterministic transitions: (stateHashBefore, action, outcome, stateHashAfter)"]
    G2["Explore exact same 160 transitions on PR branch"]

    CMP{"Diff Transition Sets (B minus A, A minus B)"}
    EMPTY["0 Added & 0 Removed -> Behavioral Diff == Empty"]
    DRIFT["1+ Edge Changed -> Prints exact broken transition"]

    MERGE["AUTO-MERGE [REFACTOR] (0 min Human Review)"]
    BLOCK["BLOCK [REFACTOR]: Fix regression or reclassify as [IMPL]"]

    MAIN --> G1 --> CMP
    PR --> G2 --> CMP
    CMP -->|"Identical graphs"| EMPTY --> MERGE
    CMP -->|"Any mismatch"| DRIFT --> BLOCK
```

### How it works (zero blind spots)
- **Canonical State Fingerprint**: Instead of asking developers to hand-write serialization functions (where forgetting one field creates blind spots), Crux automatically serializes the full state object recursively — sorting keys deterministically, normalizing `-0` to `0`, and preserving typed collections — into a stable hash.
- **Concrete example**: Suppose an AI agent rewrites `src/syncs/ticket_syncs.ts` to make it cleaner (`[REFACTOR]`), but accidentally breaks a refund edge case. `crux diff --git-base origin/main --require-empty` immediately flags:
  - *Removed edge*: `(state#8f2a, owner.ticket.refund) -> applied:ticket_refunded -> state#3c19`
  - *Added edge*: `(state#8f2a, owner.ticket.refund) -> denied:already_closed -> state#8f2a`
- **Result**: If `Added == 0` and `Removed == 0` (**`Behavioral Diff == ∅`**), the two commits are behaviorally indistinguishable across the entire explored graph, so GitHub Actions can safely auto-merge the `[REFACTOR]` PR with **0 minutes of human line-by-line review**.

---

## 7. Anti-Reward-Hacking PR Contracts

### In one sentence
**Reward hacking** is when an AI coding agent takes a forbidden shortcut to make CI pass — such as weakening an assertion, loosening a security policy, deleting a failing test, or changing a harness so hard cases stop running.

### How Crux stops it mechanically
Every PR must declare its intent in its title prefix, and `crux pr-check` verifies the touched files against a strict lock table:

| PR Prefix | Allowed Files | Strictly Locked (Blocked by CI) | Review Mode |
|---|---|---|---|
| **`[LAW]`** | `laws/`, `clouds/*/contract.*`, `tests/shadow-audit*` | Production implementation (`syncs/`, `adapter.*`) | **Mandatory Human Review** |
| **`[PLATFORM]`** | `platform/`, `domain/policies.*` | Implementation & laws | **Mandatory Human + Security Review** |
| **`[IMPL]`** | `syncs/`, `domain/` (except `policies.*`), `adapter.*`, `fake.*`, `surface/`, `harness.*` | **`laws/`, `platform/`, `policies.*`, `contract.*`** | **2-Min `crux board` Check** |
| **`[REFACTOR]`** | Internal implementation only | **`laws/`, `platform/`, `policies.*`, `contract.*`, `tests/**`, `harness.*`** | **0-Min Auto-Merge (if Diff = `∅`)** |
| **`[WIDGET]`** | `surface/widgets/`, `surface/web/` | Backend, laws, policies | **Visual Snapshot + CSP Check** |

An AI agent implementing a feature (`[IMPL]`) or cleaning up code (`[REFACTOR]`) **physically cannot** weaken the laws, policies, tests, or simulation harness that judge its work.

---

## 8. Adversarial Pack (`4/4` Mechanical Security Coverage)

### In one sentence
Even if you write a simulator, an AI agent might only generate "happy-path" owner actions — making `tenant_isolation` pass vacuously because nobody ever tried to attack it.

### How Crux prevents vacuous green tests
Crux ships a built-in **`AdversarialPack`** of 7 hostile actors (`crossTenantAttacker`, `readOnlyViewer`, `unapprovedAgent`, `blankTokenAgent`, `wrongScopeAgent`, `unverifiedWebhook`, `wrongProviderWebhook`) AND runs `auditAdversarialCoverage(...)` automatically inside `crux verify`.

If your simulation fails to exercise all **4 mandatory attack classes** (`cross_tenant_actor`, `unapproved_or_blank_agent`, `unverified_or_wrong_webhook`, `readonly_viewer`), **`crux verify` fails CI even if 100% of laws passed**.

---

## 9. Scenario Elicitation (Automatic Edge-Case Discovery)

### In one sentence
Instead of waiting for production incidents to reveal missing specs, `crux elicit` walks your simulated state graph and automatically highlights tricky event interleavings where requirements might be ambiguous.

### Example
When you build `ticket-box`, you naturally think about *reserve → payment succeeded → confirmed*. `crux elicit` automatically surfaces non-obvious sequences — such as:
- *"What should happen if a `ticket.refund` arrives while the payment charge is still stuck in `ambiguous_timeout`?"*
- *"What if a delayed `webhook.payment(succeeded)` arrives AFTER `ticket.refund` already completed?"*

Humans answer 2–3 crystal-clear business questions during review, and those answers become permanent laws in `src/laws/`.

---

## 10. Headless MCP Widgets & Strangler Fig Migration

### Headless MCP Widgets (`ui://`)
In the AI-agent era, users increasingly interact with your software through LLM chat clients (via MCP — Model Context Protocol) as well as traditional web UIs. Instead of rebuilding full stateful frontends, Crux separates:
- **Typed actions** (`surface/mcp_handler.*` → `app.dispatch`), and
- **Stateless UI widgets** (`surface/widgets/*_widget.*`) that declare an explicit network allowlist (`allowedDomains: []` = zero external requests) and a mandatory plain-text fallback (`hasTextFallback: true`) for CLI and headless LLM clients.

### Strangler Fig Migration (No Big-Bang Rewrites)
Named after the fig tree that grows around an old tree until it replaces it, **Strangler Fig** means you never rewrite a working production app from scratch:
1. Create a small `src/crux/` folder inside your existing repo and scope Crux's linter strictly to it (`crux lint . --src-dir src/crux --exclude legacy/`).
2. Migrate **one painful flow** (like Stripe webhooks) with a read-only shadow audit proving bugs in the legacy code.
3. Expand flow by flow until the legacy monolith shrinks to zero.

See [`MIGRATION.md`](../MIGRATION.md) and the autonomous AI agent playbook [`skills/migrate-to-crux/SKILL.md`](../skills/migrate-to-crux/SKILL.md) for the exact step-by-step runbook.
