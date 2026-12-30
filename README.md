# `@vaubaan/crux`

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Languages: TS · Python · Rust](https://img.shields.io/badge/Languages-TS%20%C2%B7%20Python%20%C2%B7%20Rust-0f766e.svg)](#exact-polyglot-parity-v300)
[![Zero Runtime Magic](https://img.shields.io/badge/Runtime%20Magic-Zero-1e293b.svg)](#what-the-micro-container-createcruxapp-actually-does)
[![Mechanical Gates: ARCH-000..011](https://img.shields.io/badge/Gates-ARCH--000..011-7c3aed.svg)](#the-12-mechanical-gates-arch-000011)

> **Review the crux. Prove the rest.**

Post-AI codebases rot for a simple reason: coding agents generate ten times more code than humans can meaningfully read, turning code review into rubber-stamping while tests get reward-hacked, PII leaks into logs, and over-privileged agents execute unchecked mutations. **`@vaubaan/crux`** reverses that equation by structurally separating every service into a **~15% human-reviewed crux** (business laws, default-deny policies, typed cloud contracts, scoped secrets, and a thin composition root) and a **~85% mechanically proved implementation**. Using a zero-magic polyglot micro-kernel (`createCruxApp` / `create_crux_app` / `CruxApp`), 12 native AST/lexical gates (`ARCH-000..011`), in-memory Chaos Deterministic Simulation Testing (DST), cross-commit Behavioral Diff, and a turnkey visual Review Board, Crux gives humans fast, high-signal authority over what matters across **TypeScript**, **Python 3.10+** (stdlib only), and **Rust 2021** (`std` only, zero external crates).

---

## Before vs. After `@vaubaan/crux`

```mermaid
flowchart LR
    subgraph BEFORE["BEFORE: The Post-AI Review Bottleneck"]
        direction TB
        B1["14 Agent PRs/week (600-1,400 LOC of mixed SDK glue & mocks)"]
        B2["25-45 min Slow CI (Brittle Mocks + Flaky E2E + Vanity % Coverage)"]
        B3["Exhausted Humans Rubber-Stamp Giant Diffs"]
        B4["Silent Prod Bugs (PII Logs, Spoofed Webhooks, AI Over-Privilege)"]
        B1 --> B2 --> B3 --> B4
    end

    subgraph AFTER["AFTER @vaubaan/crux: Rare, 2-Minute, High-Signal Reviews"]
        direction TB
        A1["[REFACTOR] PRs (Majority of Churn)"] -->|"Behavioral Diff == Empty (5s CI)"| A1R["AUTO-MERGED (0 min Human Review)"]
        A2["[IMPL] PRs (Features & Adapters)"] -->|"ARCH-000..011 + 100% Chaos DST + 4/4 Adversarial"| A2R["2-Min Visual Check on crux-board.html"]
        A3["[LAW] / [PLATFORM] PRs (Rare)"] -->|"<=20L Plain-English Laws + Live Security Matrix Diff"| A3R["5-Min Focused Human Decision (High Signal)"]
    end

    BEFORE -.->|"Migrate incrementally via skills/migrate-to-crux/SKILL.md"| AFTER
```

| Dimension (Typical 1-Week AI-Assisted Sprint) | Before `@vaubaan/crux` | After `@vaubaan/crux` |
|---|---|---|
| **PRs demanding human line-by-line review** | **Every single PR** (10–20/week, 500–1,400 LOC each) | **Only rare `[LAW]` / `[PLATFORM]` PRs** (~40–80 lines of plain-English laws & policies) |
| **Internal refactors & cleanups** | Blocked waiting for human approval on 800-line diffs | **Zero-review auto-merge** once `crux diff --git-base main --require-empty` proves `Behavioral Diff == ∅` |
| **Feature PRs (`[IMPL]`)** | Skimming tangled HTTP routes, SDK calls, and mocked unit tests | **2-minute visual cockpit** (`crux-board.html`): SVG topology, `100%` Chaos DST, `4/4` adversarial attacks blocked, `0` security matrix regressions |
| **CI feedback loop** | Slow & flaky (mock-mirror tests, vanity `% coverage`, PR-blocking browser E2E) | **Seconds** (`ARCH-000..011` AST gates + in-memory 200-seed Chaos DST; slow E2E demoted to nightly smoke) |
| **Confidence against AI shortcuts** | Hope the LLM "understood the spirit" | **Mechanically enforced** (laws, policies, secrets, tests & harnesses locked against `[IMPL]`/`[REFACTOR]` edits) |

---

## 1. The Logic of the 4 Pillars

Crux's four pillars are not a loose best-practices checklist — they interlock into a **closed verification loop** that traps every failure mode of AI-assisted engineering:

```mermaid
flowchart TB
    subgraph HUMAN["Human Review Boundary (~15% Crux)"]
        direction LR
        H1["src/laws/ (Plain-English Invariants)"]
        H2["src/domain/policies.* (Default-Deny Matrix)"]
        H3["src/clouds/*/contract.* (FIELD_CLASSIFICATIONS)"]
        H4["src/platform/ & src/app.* (Thin Wiring Manifest)"]
    end

    subgraph LOOP["Closed 4-Pillar Verification Loop"]
        direction TB
        P1["Pillar 1: 6-Folder Normal Form & Thin Composition Root (ARCH-000..011)"]
        P2["Pillar 2: Default-Deny Security, Data Classification & Zero-Trust Agents"]
        P3["Pillar 3: Plain-English Laws, Chaos DST & Anti-Reward-Hacking Gates"]
        P4["Pillar 4: Crux Review Board & Zero-Network MCP Surface"]
        P1 -->|"Isolates pure core from I/O & secrets"| P2
        P2 -->|"Enforces Principal & schema tags on every dispatch"| P3
        P3 -->|"Proves invariants under chaos & diffs behavior"| P4
        P4 -->|"Surfaces topology, Policy Matrix Diff & edge cases"| P1
    end

    subgraph AUTO["Mechanical Proof Zone (~85% Implementation)"]
        direction LR
        A1["src/syncs/ (Pure State Transitions)"]
        A2["src/domain/ (Pure Business Logic)"]
        A3["src/clouds/*/adapter & fake"]
        A4["src/surface/ (MCP Tools & Widgets)"]
    end

    HUMAN -->|"Defines truth & security rules (PR [LAW] / [PLATFORM])"| P1
    AUTO -->|"Verified mechanically without line-by-line review"| P3
    P4 -->|"Elicited edge cases become new permanent laws"| HUMAN
```

* **Pillar 1 — 6-Folder Normal Form & Thin Composition Root**: Every service adopts one canonical layout — `platform/`, `clouds/`, `syncs/`, `domain/`, `laws/`, and `surface/` — assembled in a single thin `src/app.{ts,py,rs}` manifest and statically enforced by native AST/lexical gates `ARCH-000..011`.
* **Pillar 2 — Default-Deny Security, Data Classification & Zero-Trust AI Agents**: Every action carries a typed `Principal` union (Human `user`, Delegated AI `agent` with scopes + `approvalToken`, Verified `webhook`, or `system` job) checked before any state change, while `FIELD_CLASSIFICATIONS` (`public | internal | pii | secret`) automatically redact sink payloads and telemetry.
* **Pillar 3 — Executable Plain-English Laws & Chaos DST**: Human-readable invariants (`ARCH-009` keeps every law function `<= 20` lines, nesting depth `<= 2`, zero magic regexes, zero `JSON.stringify`) run against the real `syncs/` + `policies` code under deterministic fault injection (`duplicate_webhook`, `ambiguous_timeout_succeeded`, `ambiguous_timeout_failed`), a mandatory `4/4` `AdversarialPack` audit, auto-derived `canonicalFingerprint` Behavioral Diff (`∅`), and anti-reward-hacking PR contracts.
* **Pillar 4 — Visual & Headless Review Surface**: `crux board` generates a self-contained zero-CDN HTML review cockpit (interactive SVG topology, `FIELD_CLASSIFICATIONS` inspector, live `Principals x Actions` Security Matrix PR Diff, and `ARCH-009` law cards), while `surface/widgets/` enforces zero-network MCP Widgets with explicit CSP `allowedDomains` and `hasTextFallback: true`.

### Why All 4 Pillars Are Structurally Necessary

| If you remove... | What immediately breaks in a post-AI codebase |
|---|---|
| **Pillar 1** (6-Folder Normal Form & Thin Root) | AI agents mix HTTP/SDK calls, `process.env`, and `Date.now()` directly into business logic — Chaos DST becomes impossible and handlers silently bypass authorization. |
| **Pillar 2** (Default-Deny Security & Data Tags) | Over-privileged AI agents trigger refunds or GDPR deletes without human `approvalToken`, spoofed webhooks mutate state, and raw `buyerEmail` / secrets leak into logs and analytics sinks. |
| **Pillar 3** (Plain-English Laws & Chaos DST) | Agents reward-hack unit tests or weaken invariants to make broken code pass, while duplicate webhooks and `ambiguous_timeout` failures corrupt production state undetected. |
| **Pillar 4** (Visual Review Board & MCP Surface) | Humans fall back to skimming 800-line diffs, miss subtle permission widenings (`FORBID -> PERMIT`), and leave ambiguous interleavings undocumented until production fails. |

---

## 2. What the Micro-Container (`createCruxApp`) Actually Does

`createCruxApp` (TypeScript), `create_crux_app` (Python), and `CruxApp` (Rust) are **not** magic DI containers: there are **zero decorators, zero reflection, zero IoC graphs, and zero monads**. It is a small, flat, zero-dependency **Composition Root + Command Dispatcher** micro-kernel enforcing two structural invariants:

1. **`ARCH-010` (Non-Bypassable Boundary)**: `src/surface/**` is statically forbidden from importing `syncs/*` or `clouds/*/adapter` directly — every command must enter through `app.dispatch(...)`.
2. **`ARCH-011` (Thin Wiring Manifest)**: `src/app.{ts,py,rs}` stays a pure declarative manifest (`<= 120` non-empty code lines, zero imperative loops, zero inline regexes, zero direct I/O/HTTP/SDK imports).

One single `src/app.*` declaration powers **both** the non-bypassable 4-stage runtime pipeline **and** all four verification/review artifacts with zero duplicate wiring:

```mermaid
flowchart LR
    subgraph MANIFEST["Single Declaration: src/app.* (<= 120 lines, ARCH-011)"]
        APP["createCruxApp (clouds, policy, syncs, laws, widgets, initState)"]
    end

    subgraph PIPE["4-Stage Non-Bypassable Dispatch Pipeline (app.dispatch)"]
        direction LR
        S1["Stage 1: Policy Gate (Default-Deny)"]
        S2["Stage 2: Pure Sync Transition"]
        S3["Stage 3: Scoped Cloud Effects & Sink Scrubbing"]
        S4["Stage 4: Automatic PII / Secret Redaction"]
        DENY["Short-Circuit Denied + Redacted Audit Log"]
        S1 -->|"forbid"| DENY
        S1 -->|"permit"| S2
        S2 -->|"typed Effects"| S3
        S3 -->|"unified FIELD_CLASSIFICATIONS"| S4
    end

    subgraph OUT["4 Outputs From One Single App"]
        direction TB
        O1["Production Dispatch (Live Cloud Adapters + Telemetry)"]
        O2["Chaos DST & AdversarialPack 4/4 (app.verify)"]
        O3["Policy Matrix & Git Behavioral Diff (crux diff --git-base)"]
        O4["Turnkey Crux Review Board HTML (crux board)"]
    end

    APP -->|"Enforced by ARCH-010"| S1
    S4 --> O1
    APP -->|"toSimulatableSystem()"| O2
    APP -->|"evaluatePolicyMatrix() & BFS Graph"| O3
    APP -->|"exportBoardSnapshot()"| O4
```

### Real Code: `examples/ts/src/app.ts` (24-Line Wiring Core)

```ts
export function createApp(opts: { variant?: TicketVariant } = {}) {
  const variant = opts.variant ?? 'clean';
  return createCruxApp<TicketWorld, TicketAction>({
    name: 'ticket-box',
    targetOrgId: 'orgA',
    clouds: [
      defineCloud({ name: 'payments', label: 'Payments Cloud', fields: PAYMENTS_FIELDS, operations: PAYMENTS_OPERATIONS }),
      defineCloud({ name: 'notifications', label: 'Notifications Sink', fields: NOTIF_FIELDS, operations: NOTIFICATIONS_OPERATIONS }),
    ],
    policy: definePolicy<TicketAction>({ actions: TICKET_ACTIONS, evaluate: evaluateTicketPolicy }),
    syncs: createTicketSyncs(variant),
    laws: TICKET_LAWS,
    widgets: [
      defineWidget({
        uri: BOX_OFFICE_WIDGET.uri,
        title: BOX_OFFICE_WIDGET.title,
        allowedDomains: BOX_OFFICE_WIDGET.allowedDomains,
        hasTextFallback: BOX_OFFICE_WIDGET.hasTextFallback,
        renderTextFallback: renderBoxOfficeText,
      }),
    ],
    initState: initTicketWorld,
    simulation: TICKET_SIMULATION,
  });
}
```

> Want to see how `createCruxApp` swaps live adapters for chaos fakes and derives canonical fingerprints internally? Read the full visual deep dive in **[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)**.

---

## 3. 30-Second Reference Skeleton: `ticket-box` (Identical in TS, Python & Rust)

All three languages ship the exact same event box-office skeleton (`event_1`, `capacity = 2`, `priceCents = 5000`, `orgId = "orgA"`) under [`examples/ts/`](./examples/ts/), [`examples/python/`](./examples/python/), and [`examples/rust/`](./examples/rust/):

* **2 Declared Clouds**: `payments` (`createCharge`, `refundCharge`, `anonymizeBuyer`) and `notifications` (`trackEvent`, `purgeSubject`), both tagging `buyerEmail: "pii"` and `webhookSecret: "secret"` in `FIELD_CLASSIFICATIONS`.
* **4 Canonical Actions**: `ticket.reserve` (owner/member or agent with `tickets:write`), `ticket.refund` (owner or agent with `billing:refund` + non-empty `approvalToken`), `webhook.payment` (**only** verified `stripe` webhooks; denies even owners), and `gdpr.anonymize` (**only** owner or `system` `reconciler`/`gdpr_purge`; denies all AI agents).
* **4 Plain-English Laws** (`ARCH-009` compliant): `law_no_overselling` (`safety`), `law_paid_or_released` (`liveness`), `law_tenant_and_agent_isolation` (`security`), and `law_zero_pii_or_secret_leak` (`gdpr`).
* **1 Zero-Network MCP Widget**: `ui://ticket-box/status` (`allowedDomains: []`, `hasTextFallback: true`).

### Verified 3-Language Parity (`ticket-box`)

| Verification Signal | TypeScript ([`examples/ts/`](./examples/ts/)) | Python ([`examples/python/`](./examples/python/)) | Rust ([`examples/rust/`](./examples/rust/)) |
|---|---|---|---|
| **Composition Root (`src/app.*`)** | `52` lines (`ARCH-011` `<= 120`) | `58` lines (`ARCH-011` `<= 120`) | `54` lines (`ARCH-011` `<= 120`) |
| **Gate 1a Lint (`ARCH-000..011`)** | `16` files · `0` violations | `17` files · `0` violations | `27` files · `0` violations |
| **Plain-English Laws (`ARCH-009`)** | `4` laws (`<= 12` lines/fn) | `4` laws (`<= 12` lines/fn) | `4` laws (`<= 12` lines/fn) |
| **150-Seed Chaos DST (`clean`)** | `2,700` steps · `236` faults · `100%` | `2,700` steps · `236` faults · `100%` | `2,700` steps · `236` faults · `100%` |
| **`AdversarialPack` Coverage** | `4/4` (`100%`) | `4/4` (`100%`) | `4/4` (`100%`) |
| **`buggy_oversell` Variant** | Caught at `seed=4` (`law_no_overselling`) | Caught at `seed=4` (`law_no_overselling`) | Caught at `seed=4` (`law_no_overselling`) |
| **`buggy_leak` Variant** | Caught at `seed=1` (`law_zero_pii_or_secret_leak`) | Caught at `seed=1` (`law_zero_pii_or_secret_leak`) | Caught at `seed=1` (`law_zero_pii_or_secret_leak`) |
| **`refactored` Behavioral Diff** | `∅` (`160` edges · `0` added / `0` removed) | `∅` (`160` edges · `0` added / `0` removed) | `∅` (`160` edges · `0` added / `0` removed) |

### How `ticket-box` Survives Chaos & Hostile AI Agents

```mermaid
sequenceDiagram
    participant Caller as Owner / Webhook / Unapproved Agent
    participant App as CruxApp (Stage 1 Policy + Stage 2-4 Pipeline)
    participant Pay as Payments Cloud (Idempotent Ledger)
    participant Rec as System Reconciler

    Note over Caller,Rec: 1. Ambiguous Timeout on ticket.reserve(t1)
    Caller->>App: dispatch(Owner, "ticket.reserve", t1)
    App->>App: Stage 1 Policy -> PERMIT (user_reserve_ok)
    App->>App: Stage 2 Sync -> ticket t1 = pending + open ob_charge_t1
    App->>Pay: Stage 3 Effect createCharge (idempotencyKey = "charge:t1")
    Pay-->>App: FAULT: ambiguous_timeout (partner committed, caller timed out)
    App-->>Caller: applied (ob_charge_t1 stays pending, buyerEmail redacted in telemetry)
    Rec->>Pay: reconcile() retries createCharge with idempotencyKey = "charge:t1"
    Pay-->>Rec: idempotent no-op (already committed) -> ob_charge_t1 = settled

    Note over Caller,Rec: 2. Duplicate Stripe Webhook (2x Delivery)
    Caller->>App: dispatch(VerifiedStripeWebhook, "webhook.payment", wh_ok_t1)
    App->>App: Stage 1 Policy -> PERMIT -> ticket t1 = confirmed
    Caller->>App: FAULT: duplicate_webhook(2x) replays wh_ok_t1
    App-->>Caller: deduped: duplicate_webhook_event (zero double mutation)

    Note over Caller,Rec: 3. Unapproved AI Agent Attempts ticket.refund(t1)
    Caller->>App: dispatch(UnapprovedAgent [no approvalToken], "ticket.refund", t1)
    App->>App: Stage 1 Policy -> FORBID (agent_approval_token_required)
    App-->>Caller: denied (Stage 2 Sync & Payments Cloud NEVER invoked, audit log redacted)
```

---

## 4. The 12 Mechanical Gates (`ARCH-000..011`)

Gate 1a runs natively in TypeScript (Compiler API AST), Python (stdlib `ast`), and Rust (`crux-rs-lint` lexical/structural scanner):

| Rule | Enforced Zone | What It Blocks / Requires | Why It Exists |
|---|---|---|---|
| **`ARCH-000`** | Entire `--src-dir` | Fails closed if `0` source files are matched | Eliminates silent false-green CI runs on misconfigured paths |
| **`ARCH-001`** | Outside `platform/secrets.*` | Bans direct `process.env` / `os.environ` / `std::env::var` | Centralizes credential scoping and auditability |
| **`ARCH-002`** | Outside `platform/telemetry.*` | Bans raw `console.*` / `print()` / `println!` (incl. `surface/` & `adapter.*`) | Prevents unredacted PII and secrets from leaking to stdout |
| **`ARCH-003`** | `syncs/`, `domain/` | Bans nondeterminism (`Date.now`, `new Date`, `Math.random`, `randomUUID`) | Guarantees 100% reproducible Chaos DST replay from any seed |
| **`ARCH-004`** | `syncs/`, `domain/` | Bans direct `fetch()` and external I/O / SDK imports | Keeps business state transitions pure and testable at Level 0 |
| **`ARCH-005`** | All 6 folders | Enforces strict Import DAG (no `syncs/domain -> adapter/fake/surface/secrets`; no `domain -> syncs`; stateless widgets) | Stops hexagonal boundary erosion and spaghetti shortcuts |
| **`ARCH-006`** | Outside `platform/secrets.*` & `workers/reconciler*` / `workers/system-*` | Strictly isolates privileged `SERVICE_ROLE` credentials | Prevents RLS bypasses inside user-facing routes or tools |
| **`ARCH-007`** | `clouds/*/contract.*` | Requires exported `FIELD_CLASSIFICATIONS` (`public \| internal \| pii \| secret`) | Drives automatic Stage 3/4 sink & telemetry redaction |
| **`ARCH-008`** | `surface/widgets/*_widget.*` | Requires explicit CSP `allowedDomains` array and `hasTextFallback: true` | Keeps MCP Widgets zero-network by default and CLI-accessible |
| **`ARCH-009`** | `laws/**` | Max `20` non-empty lines/fn, nesting depth `<= 2`, zero magic regexes, zero `JSON.stringify` | Keeps the ~15% human-reviewed law surface crisp and auditable |
| **`ARCH-010`** | `surface/**` | Forbids importing `syncs/*` or `clouds/*/adapter` directly | Forces every surface call through `app.dispatch(...)` |
| **`ARCH-011`** | `src/app.{ts,py,rs}` | Max `120` non-empty code lines, zero imperative loops, zero regexes, zero direct I/O/SDK imports | Keeps the Composition Root a pure declarative wiring manifest |

---

## 5. Anti-Reward-Hacking PR Flow

Coding agents cannot silently weaken laws, policies, contracts, tests, or simulation harnesses to make an implementation pass. Gate 1b (`crux pr-check`) classifies every PR by its mandatory prefix and enforces strict file-ownership contracts:

```mermaid
flowchart LR
    PR["Pull Request Opened"] --> G1B["Gate 1b: crux pr-check (Anti-Reward-Hacking Contract)"]

    G1B -->|"[LAW] (laws/, contract.*, shadow-audit*)"| H1["Mandatory Human Review (Auto-Merge Disabled)"]
    G1B -->|"[PLATFORM] (platform/, domain/policies.*)"| H2["Mandatory Human + Security Review"]
    G1B -->|"[IMPL] (syncs/, domain/, adapter/fake)"| C1["Gates 1a + 2 Chaos DST + 3 Board/Elicit"]
    G1B -->|"[REFACTOR] (internal code ONLY, tests/harness LOCKED)"| C2["Gates 1a + 2 Chaos DST + 3 Git Behavioral Diff"]
    G1B -->|"[WIDGET] (surface/widgets/, surface/web/)"| C3["Gate 1a CSP ARCH-008 + Multi-State Snapshots"]

    C1 -->|"100% Chaos Survival + 4/4 Adversarial"| R1["5-Min Human Cockpit (crux board: Diff + Elicited Scenarios)"]
    C2 -->|"Behavioral Diff == Empty (0 added / 0 removed)"| R2["Zero-Human-Review Auto-Merge"]
    C2 -->|"Behavioral Diff != Empty"| BLK["BLOCKED: Reclassify as [IMPL] or Fix Regression"]
    C3 -->|"CSP Unchanged & Text Fallback Verified"| R3["Visual Snapshot Review"]
```

---

## 6. Quick Start, Polyglot Parity & Exports

### Quick Start

```bash
npm install
npm test          # Builds TS + Rust and runs all TS, Python (unittest), and Rust (cargo test) suites

# Gate 1a: Fail-closed Polyglot Linter (ARCH-000..011) on ticket-box (TS, Python, Rust)
npm run lint:arch

# Gate 1a (Brownfield Strangler Fig): scope to src/crux and exclude legacy paths
npx crux lint . --src-dir src/crux --exclude legacy/ --exclude "*.legacy.ts"

# Gate 1b: Polyglot Anti-Reward-Hacking PR Contract Gate
npx crux pr-check --type IMPL --files examples/ts/src/syncs/ticket_syncs.ts
npx crux pr-check --type LAW --files examples/ts/src/laws/ticket_laws.ts,tests/shadow-audit-legacy.test.ts

# Gate 2: Chaos DST across TS, Python, and Rust (150 seeds) — and watch buggy variants fail immediately!
npm run verify
node dist/src/cli.js verify --lang all --seeds 150 --variant buggy_oversell
node dist/src/cli.js verify --lang all --seeds 150 --variant buggy_leak

# Gate 3a & 3b: Behavioral Diff (refactored == ∅) & Domain-Agnostic Scenario Elicitation
npm run diff:demo
node dist/src/cli.js diff --lang all --mode behavior-change
npm run elicit:demo

# Cross-Commit Git Behavioral Diff & Turnkey Review Board
node dist/src/cli.js diff --git-base main --app dist/src/app.js --require-empty
npm run board:demo

# Bootstrap a fresh 6-folder Normal Form project (alias: cx)
npx crux init ./my-service --lang ts
npx crux init ./my-worker --lang python
npx crux init ./my-engine --lang rust

# Unified Polyglot Post-AI Quality Metrics Dashboard
npm run metrics
```

### Exact Polyglot Parity (v3.0.0)

| Component | TypeScript (`@vaubaan/crux`) | Python (`vaubaan-crux`, stdlib only) | Rust (`crux_rs`, `std` only, 0 crates) |
|---|---|---|---|
| **Composition Root Micro-Kernel** | `src/core/runtime.ts` (`@vaubaan/crux/runtime`) | `python/crux_py/runtime.py` (`create_crux_app`) | `rust/crux_rs/src/runtime.rs` (`CruxApp`) |
| **6-Folder Primitives** | `src/core/types.ts` (`@vaubaan/crux/core`) | `python/crux_py/core_types.py` | `rust/crux_rs/src/types.rs` |
| **Gate 1a — Linter `ARCH-000..011`** | `src/tools/ast-linter.ts` (`@vaubaan/crux/lint`) | `python/crux_py/ast_linter.py` (stdlib `ast`) | `rust/crux_rs/src/linter/` (`crux-rs-lint`) |
| **Gate 1b — PR Contract Gate** | `src/tools/pr-contract.ts` (`@vaubaan/crux/pr-contract`) | shared (`.ts`, `.py`, `.rs`, monorepo & brownfield) | shared |
| **Gates 2 & 3 — Chaos DST, Auto-Fingerprint & Elicitation** | `src/tools/dst-engine.ts` (`@vaubaan/crux/dst`) | `python/crux_py/dst_engine.py` (`canonical_fingerprint`) | `rust/crux_rs/src/dst_engine.rs` (`canonical_debug_fingerprint`) |
| **Gate 3a — Cross-Commit Git Diff (`--app` / `--harness`)** | `src/tools/git-diff-runner.ts` (`@vaubaan/crux/git-diff`) | compatible via `--harness` | compatible via `cargo test` |
| **Turnkey Review Board + Security Matrix PR Diff** | `src/tools/board-generator.ts` (`@vaubaan/crux/board`) | `app.export_board_snapshot()` | `app.evaluate_policy_matrix()` |
| **Adversarial Pack + 4/4 Coverage Audit** | `src/tools/adversarial.ts` (`@vaubaan/crux/adversarial`) | `python/crux_py/adversarial.py` (`adversarial_principals`) | `rust/crux_rs/src/adversarial.rs` (`audit_adversarial_coverage`) |
| **Canonical `ticket-box` Skeleton** | [`examples/ts/`](./examples/ts/) | [`examples/python/`](./examples/python/) | [`examples/rust/`](./examples/rust/) |
| **Bootstrap CLI** | `crux init ./app --lang ts` | `crux init ./worker --lang python` | `crux init ./engine --lang rust` |

### TypeScript Package Exports (`@vaubaan/crux`)

```ts
import {
  createCruxApp,
  defineCloud,
  definePolicy,
  defineLaw,
  defineSync,
  defineWidget,
  defineSimulation,
  redactWithSchema,
} from '@vaubaan/crux/runtime';
import { generateCruxBoardHtml, runCruxBoard, computePolicyMatrixDiff } from '@vaubaan/crux/board';
import {
  canonicalFingerprint,
  runDstVerification,
  computeBehavioralDiff,
  elicitAmbiguousScenarios,
} from '@vaubaan/crux/dst';
import { runGitBehavioralDiff } from '@vaubaan/crux/git-diff';
import {
  AdversarialPack,
  adversarialPrincipals,
  auditAdversarialCoverage,
  ADVERSARIAL_NUMBERS,
  ADVERSARIAL_STRINGS,
  ADVERSARIAL_FAULTS,
} from '@vaubaan/crux/adversarial';
import { runArchLint, runPolyglotArchLint } from '@vaubaan/crux/lint';
import { checkPrContract } from '@vaubaan/crux/pr-contract';
import type { CallOutcome, ExecutionContext, LawDefinition, Principal } from '@vaubaan/crux/core';
```

### Migrating an Existing Repository with an AI Coding Agent

Point any coding agent (Antigravity, Claude Code, Codex, Cursor) directly at **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** (also bundled inside `node_modules/@vaubaan/crux/skills/migrate-to-crux/SKILL.md` after `npm install -D @vaubaan/crux`):

> *Read `skills/migrate-to-crux/SKILL.md` from `@vaubaan/crux` and migrate our highest-risk flow incrementally via Strangler Fig (`src/crux/`), rewire `AGENTS.md` / `WORKFLOW.md` / PR templates (respecting `@vaubaan/harness` if present), and free our CI/CD by replacing mock-heavy unit tests and vanity coverage gates with fast Crux gates, `crux-board.html` PR artifacts, and zero-review `[REFACTOR]` auto-merge.*

### Documentation

* **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** — **Executable AI Agent Migration Playbook**: Strangler Fig migration, workflow rewiring, `@vaubaan/harness` coexistence, and ready-to-drop GitHub Actions YAML to free your CI/CD.
* **[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)** — Deep-dive visual architecture reference: 6-folder Import DAG, dual-mode `createCruxApp` internals, 4-Pillar failure-mode neutralization map, and canonical state-graph Behavioral Diff.
* **[`WORKFLOW.md`](./WORKFLOW.md)** — Operational lifecycle constitution: 5 actors, 5 PR contracts (`[LAW]`, `[PLATFORM]`, `[IMPL]`, `[REFACTOR]`, `[WIDGET]`), 7 stages, 12 CI/CD & production jobs, and incident feedback loop.
* **[`MIGRATION.md`](./MIGRATION.md)** — Incremental 5-stage brownfield migration (*Strangler Fig*), CI liberation matrix, coexistence with `@vaubaan/harness`, and *Minimum Adversarial Action Set* checklist.
* **[`ARTICLE.md`](./ARTICLE.md)** — Deep-dive thesis on post-AI software architecture & verification.
* **[`AGENTS.md`](./AGENTS.md)** — Polyglot imperative rules for coding agents.
* **[`LICENSE`](./LICENSE)** — MIT License.
