# `@vaubaan/crux`

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Languages: TS · Python · Rust](https://img.shields.io/badge/Languages-TS%20%C2%B7%20Python%20%C2%B7%20Rust-0f766e.svg)](#exact-polyglot-parity-v300)
[![Zero Magic](https://img.shields.io/badge/Runtime%20Magic-Zero-1e293b.svg)](#4-what-createcruxapp-actually-does-your-apps-single-front-door)
[![12 Guardrails](https://img.shields.io/badge/Guardrails-12%20Automated%20Checks-7c3aed.svg)](#6-the-12-automated-guardrails-plain-english--ci-codes)

> **Review the crux. Prove the rest.**

If you code with AI agents (Cursor, Claude Code, Codex, Antigravity), you already know the two new bottlenecks:
1. **Too many huge PRs**: AI can write ten 1,000-line PRs before lunch. Humans stop reading carefully and start clicking "Approve" blindly — until an AI leaks user emails in `console.log`, forgets a permission check, or breaks a Stripe webhook.
2. **Slow, flaky CI**: Running Docker, Postgres, mocks, and Playwright browsers on every push takes 25–45 minutes — and AI agents love cheating by weakening tests to make CI pass.

**`@vaubaan/crux`** solves both problems in **TypeScript**, **Python 3.10+** (stdlib only), and **Rust 2021** (zero external crates). It organizes your app so that:
- **Humans only review ~15% of the code** — short plain-English rules, permissions, privacy tags, and one ~50-line wiring file.
- **Machines prove the other ~85% in ~0.2 seconds** — by simulating 200 "bad days on the internet" in memory (timeouts, duplicate webhooks, rogue AI agents) and automatically proving when a refactor changed **zero** behavior.

> **Two-level documentation:** Every section below is written in **plain English for any developer with 2 years of experience** (no architecture textbook required). Want the formal theory and academic/industry references? Open any **`🎓 Theory & References`** dropdown — or read the full guide in **[`docs/CONCEPTS.md`](./docs/CONCEPTS.md)**.

---

## Before vs. After `@vaubaan/crux`

```mermaid
flowchart LR
    subgraph BEFORE["BEFORE: Too Many Giant PRs + Slow Flaky CI"]
        direction TB
        B1["14 AI PRs/week (600-1,400 lines of routes, SDK calls & mocks)"]
        B2["25-45 min CI (Docker + Brittle Mock Tests + Flaky Browser E2E)"]
        B3["Exhausted Devs Click Approve Without Reading"]
        B4["2am Prod Bugs (Leaked Emails, Fake Webhooks, Rogue AI Refunds)"]
        B1 --> B2 --> B3 --> B4
    end

    subgraph AFTER["AFTER @vaubaan/crux: Rare, 2-Min Reviews + 10x Faster CI"]
        direction TB
        A1["[REFACTOR] PRs (Code Cleanups)"] -->|"Proved 0 Behavior Change (5s CI)"| A1R["AUTO-MERGED (0 min Human Review)"]
        A2["[IMPL] PRs (Features & Bugfixes)"] -->|"12 Guardrails + 200 Bad-Day Sims + 7 Fake Hackers"| A2R["2-Min Visual Check (crux-board.html)"]
        A3["[LAW] / [PLATFORM] PRs (Rare)"] -->|"Short Plain-English Rules + Visual Permission Diff"| A3R["5-Min Focused Human Decision"]
    end

    BEFORE -.->|"Adopt one feature at a time (skills/migrate-to-crux/SKILL.md)"| AFTER
```

| Typical 1-Week AI-Assisted Sprint | Before `@vaubaan/crux` | After `@vaubaan/crux` |
|---|---|---|
| **PRs you must read line by line** | **Every PR** (10–20/week, 500–1,400 lines each) | **Only rare `[LAW]` / `[PLATFORM]` PRs** (~40–80 lines of plain-English rules & permissions) |
| **Cleanup / refactor PRs** | Stuck waiting for a senior dev to read 800 lines | **0-minute auto-merge** once `crux diff` proves identical behavior to `main` |
| **Feature PRs (`[IMPL]`)** | Scrolling through tangled routes, Stripe SDK calls, and mocks | **2-minute visual report** (`crux-board.html`): system map, `100%` stress-test pass, `4/4` attacks blocked |
| **CI wait time per push** | **25–45 min** (Docker DBs, mocked tests, `% coverage`, Playwright) | **~5–15 seconds** (in-memory stress test + guardrails; slow browser E2E runs nightly) |
| **Can an AI cheat to pass CI?** | Yes — edits tests, skips checks, logs raw secrets | **No — locked by CI**: feature & refactor PRs cannot touch rules, permissions, or tests |

---

## 1. How Crux Makes CI 10× Faster — and How to Plug Into GitHub Actions

Why is normal CI so slow? Because when your business logic is mixed with `fetch()`, Postgres queries, and Stripe SDK calls, **every single PR push has to boot Docker, seed databases, call sandboxes, and launch headless Chrome** just to test basic app behavior.

### The 3 Moves That Cut PR CI From 30 Minutes to ~10 Seconds

1. **Test 200 "Bad Days" in Memory in ~0.2 Seconds (No Docker, No Network, No Chrome)**:
   Crux keeps your core business logic 100% separate from real network calls and clocks. Because of that, Crux can run **200 randomized stress-test sessions (`2,700+` actions + duplicate webhooks + timeouts + fake attackers) inside one single Node/Python/Rust process in under 1 second**.
2. **Delete Slow "CI Theater"**:
   Stop maintaining hundreds of mocked unit tests that break every time you rename a helper, and stop enforcing arbitrary `% line coverage` numbers (AI hits 95% coverage easily without proving anything). Keep real checks: **100% of business rules survive chaos + all 4 attacker classes get blocked**.
3. **Run CI in 3 Speed Tiers** (you still keep real DB/Stripe/browser tests — you just stop running the slow ones on every single commit!):

```mermaid
flowchart TB
    subgraph T1["TIER 1: Every PR Push (~5-15 seconds, Blocking)"]
        direction LR
        C1["Build / Typecheck"]
        C2["12 Safety Guardrails (crux lint)"]
        C3["PR Lock Check (crux pr-check)"]
        C4["200 Bad-Day Stress Tests (crux verify, ~0.2s)"]
        C5["Did Refactor Break Anything? (crux diff) -> Auto-Merge [REFACTOR]"]
        C6["Upload Visual Report (crux-board.html)"]
        C1 --> C2 --> C3 --> C4 --> C5 --> C6
    end

    subgraph T2["TIER 2: Before Merge / Release (~2-4 min)"]
        direction LR
        M1["Real-Infra Smoke Tests (Real Postgres RLS, Stripe Test Mode, HTTP Adapters)"]
    end

    subgraph T3["TIER 3: Nightly / Post-Deploy (Background, Non-Blocking)"]
        direction LR
        N1["Slow Browser E2E (Playwright) + Production Shadow Replay"]
    end

    T1 -->|"Approved or [REFACTOR] Auto-Merged"| T2 -->|"Green on Main"| T3
```

<details>
<summary><strong>🎓 Theory & References: Fast Deterministic Feedback Loops & Why Line Coverage Fails Post-AI</strong></summary>

Traditional testing pyramids invert under AI coding: generating unit-test mocks is free for an LLM, turning `% line coverage` into a classic victim of **Goodhart's Law**, while slow end-to-end tests stay bound by real I/O latency. By isolating a pure deterministic core (*Functional Core, Imperative Shell*), Tier 1 executes exhaustive **Deterministic Simulation Testing (DST)** in-process in milliseconds, reserving real-infrastructure tests strictly for boundary fidelity (Tier 2) and asynchronous production shadow replay (Tier 3).

- **References**:
  - Marilyn Strathern (1997), *Goodhart's Law* (*"When a measure becomes a target, it ceases to be a good measure"*).
  - Will Wilson (FoundationDB), *"Testing Distributed Systems w/ Deterministic Simulation"*, Strange Loop 2014 — [YouTube talk](https://www.youtube.com/watch?v=4fFDFbi3toc).
  - Gary Bernhardt, *"Boundaries"* (2012) — [destroyallsoftware.com/talks/boundaries](https://www.destroyallsoftware.com/talks/boundaries).

</details>

### Copy-Paste GitHub Actions Setup (3 Steps, 5 Minutes)

#### Step 1 — Add `.github/workflows/crux.yml`

```yaml
name: Crux Fast PR Gates & Auto-Merge

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

permissions:
  contents: write
  pull-requests: write

env:
  SRC_DIR: src               # Use "src/crux" if migrating an existing app one feature at a time
  APP_ENTRY: dist/src/app.js # Your compiled src/app.ts
  BUILD_CMD: npm run build

jobs:
  crux-fast-gates:
    name: Fast PR Checks (Guardrails · PR Locks · Stress Test · Visual Board)
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0     # Needed so crux diff can compare your PR against origin/main

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - run: npm ci && ${{ env.BUILD_CMD }}

      # 1. Run the 12 automated safety & clean-structure guardrails
      - name: Safety Guardrails
        run: npx crux lint . --src-dir "${{ env.SRC_DIR }}"

      # 2. Check the PR prefix ([LAW], [PLATFORM], [IMPL], [REFACTOR], [WIDGET]) and file locks
      - name: PR Category Locks (Stop AI Cheating)
        if: github.event_name == 'pull_request'
        id: pr
        env:
          PR_TITLE: ${{ github.event.pull_request.title }}
        run: |
          PR_TYPE=$(echo "$PR_TITLE" | sed -n 's/^\[\([A-Z]*\)\].*/\1/p')
          if [ -z "$PR_TYPE" ]; then
            echo "PR title must start with [LAW], [PLATFORM], [IMPL], [REFACTOR], or [WIDGET]"
            exit 1
          fi
          echo "type=$PR_TYPE" >> "$GITHUB_OUTPUT"
          FILES=$(git diff --name-only origin/main...HEAD | paste -sd, -)
          npx crux pr-check --type "$PR_TYPE" --src-dir "${{ env.SRC_DIR }}" --files "$FILES"

      # 3. Run 200 randomized "bad-day" simulations + 4/4 fake-hacker check (~0.2s in memory)
      - name: Fast In-Memory Stress Test (Chaos DST)
        run: npx crux verify . --app "${{ env.APP_ENTRY }}" --seeds 200

      # 4. If this is a [REFACTOR] PR, prove it produces 0 behavioral differences vs origin/main
      - name: Prove Zero Behavior Change vs main
        if: github.event_name == 'pull_request' && steps.pr.outputs.type == 'REFACTOR'
        run: |
          npx crux diff . \
            --git-base origin/main \
            --app "${{ env.APP_ENTRY }}" \
            --build-cmd "${{ env.BUILD_CMD }}" \
            --require-empty

      # 5. Build the interactive HTML review board (system map + live permission diff)
      - name: Generate Visual Review Board
        if: github.event_name == 'pull_request'
        run: |
          npx crux board . \
            --app "${{ env.APP_ENTRY }}" \
            --git-base origin/main \
            --build-cmd "${{ env.BUILD_CMD }}" \
            --out crux-board.html

      - name: Upload crux-board.html Artifact
        if: github.event_name == 'pull_request'
        uses: actions/upload-artifact@v4
        with:
          name: crux-review-board
          path: crux-board.html

      # 6. Auto-merge [REFACTOR] PRs that proved 0 behavior change
      - name: Auto-Merge Safe [REFACTOR]
        if: github.event_name == 'pull_request' && steps.pr.outputs.type == 'REFACTOR'
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: gh pr merge --auto --squash "${{ github.event.pull_request.number }}"
```

#### Step 2 — Add `.github/CODEOWNERS` ONLY on the ~15% Human Files

In GitHub **Settings → General**, check **Allow auto-merge**, and set branch protection to require **CODEOWNERS approval** (not blanket approval on every file). Now humans are **always** pinged when business rules or permissions change, while proven safe `[REFACTOR]` PRs merge automatically:

```text
# .github/CODEOWNERS — Human review required ONLY on the ~15% Crux
/src/laws/               @your-org/maintainers
/src/platform/           @your-org/maintainers
/src/domain/policies.*   @your-org/maintainers
/src/clouds/*/contract.* @your-org/maintainers
/src/app.*               @your-org/maintainers
```

#### Step 3 — Add `.github/PULL_REQUEST_TEMPLATE.md`

Remind devs and AI agents to start every PR title with one of the 5 prefixes below.

---

## 2. The 6 Folders Explained Simply (Where Does Code Go?)

Think of Crux as **6 clearly labeled drawers** plus **2 small entry files** (`app` and `harness`). Every file has one obvious home, and `crux lint` stops anyone (human or AI) from putting code in the wrong drawer:

```text
src/
├── app.{ts,py,rs}              # The Front Door (~50 lines): connects all 6 drawers in one place
├── harness.{ts,py,rs}          # The Test Simulator: sets up the fake world & bad-day events
├── platform/                   # [HUMAN REVIEW] Secrets (ONLY place to read env vars) & Redacted Logger
├── clouds/<partner>/           # Every external API/DB you talk to (Stripe, Postgres, Mux, Email...)
│   ├── contract.{ts,py,rs}     #   [HUMAN REVIEW] Data fields + privacy tags (public / internal / pii / secret)
│   ├── fake.{ts,py,rs}         #   [AUTO-PROVED] Tiny in-memory fake of that API (for 0.2s stress tests)
│   └── adapter.{ts,py,rs}      #   [AUTO-PROVED] Real SDK wrapper (Stripe SDK, fetch, SQL)
├── domain/                     # Pure math & business helpers (NO network, NO Date.now, NO Math.random)
│   └── policies.{ts,py,rs}     #   [HUMAN REVIEW] Who is allowed to do what (users, AI agents, webhooks)
├── syncs/                      # [AUTO-PROVED] Core workflows: takes (state, input) -> returns (newState, API calls to run)
├── laws/                       # [HUMAN REVIEW] Short plain-English rules that must NEVER break
└── surface/                    # [AUTO-PROVED] Routes, MCP tools & UI widgets (MUST call app.dispatch, never bypass it)
```

| Folder | What Goes Inside (Plain English) | Who Reviews It? | Strictly Forbidden Inside |
|---|---|---|---|
| **`platform/`** | Reading `.env` / secrets (`secrets.*`) and safe logging (`telemetry.*`) | **Human** (`[PLATFORM]`) | Business logic |
| **`clouds/*/contract.*`** | List of fields + privacy labels (`public`, `internal`, `pii`, `secret`) | **Human** (`[LAW]`) | Real SDKs (`stripe`, `fetch`, etc.) |
| **`clouds/*/adapter & fake`** | Real API calls (`adapter`) + fast in-memory fake (`fake`) | **Machine** (`[IMPL]`) | Raw `console.log` / `print()` / `println!` |
| **`domain/`** | Pure business logic + **`policies.*`** (permission rules) | `policies.*`: **Human** · Rest: **Machine** | `Date.now()`, `Math.random()`, `fetch()`, SDKs |
| **`syncs/`** | Workflow functions returning new state + list of API calls to execute | **Machine** (`[IMPL]`) | Clocks, randomness, `fetch()`, SDKs, secrets |
| **`laws/`** | Short, plain-English checks (e.g. *"Never sell more tickets than seats"*) | **Human** (`[LAW]`) | Functions `> 20` lines, deep `if` nesting, regexes |
| **`surface/`** | HTTP routes, MCP AI tools, stateless UI widgets | **Machine** (`[IMPL]`/`[WIDGET]`) | Skipping `app.dispatch(...)` to call `syncs/` or `adapter` directly |
| **`src/app.*`** | Tiny ~50-line wiring file connecting the 6 folders | **Human** (`CODEOWNERS`) | `> 120` lines, loops (`for`/`while`), regexes, direct `fetch()` |

> **What does "critical vs. sink effect" mean in `syncs/`?**
> Instead of calling `stripe.charges.create()` directly inside your workflow, a `sync` simply **returns a list of actions to run**:
> - **`critical` effect** = must eventually succeed (like charging or refunding a card). If it times out, a background reconciler retries it safely using an `idempotencyKey`.
> - **`sink` effect** = best-effort fire-and-forget (like sending an analytics event). If analytics is down, your user's purchase still succeeds — and Crux automatically scrubs emails/secrets out of it first.

<details>
<summary><strong>🎓 Theory & References: Hexagonal Architecture (6-Folder Normal Form) & Transactional Outbox</strong></summary>

This 6-folder layout is a mechanically enforced **Normal Form** of **Hexagonal Architecture (Ports & Adapters)** combined with the **Transactional Outbox** effect model:

- **Strict Import DAG**: `surface -> app -> syncs -> domain` and `syncs -> clouds/*/contract`, while concrete `adapter`/`fake` modules point inward to `contract` and `platform`.
- **Effect Isolation**: Returning pure `Effect` data structures (`critical` vs. `sink`) turns distributed side effects into inspectable values, eliminating hidden network I/O inside business transitions.
- **References**:
  - Alistair Cockburn (2005), *"Hexagonal Architecture (Ports and Adapters)"* — [alistair.cockburn.us/hexagonal-architecture](https://alistair.cockburn.us/hexagonal-architecture/).
  - Neal Ford, Rebecca Parsons & Patrick Kua, *Building Evolutionary Architectures* (O'Reilly, 2022) — *Architectural Fitness Functions*.
  - Chris Richardson, *Microservices Patterns* (Manning, 2018) — [Transactional Outbox Pattern](https://microservices.io/patterns/data/transactional-outbox.html).
  - Full visual Import DAG in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

</details>

---

## 3. The 5 PR / Commit Categories (Why They Stop AI Cheating)

In a normal repo, an AI agent fixing a bug can quietly edit a test or loosen a permission check in the same PR so CI turns green.

Crux stops it with **5 PR title prefixes**. Each prefix unlocks ONLY certain folders and **locks everything else** in CI (`crux pr-check`):

| PR / Commit Prefix | Use It When... | Folders You Can Edit | Locked Folders (CI Fails!) | How It Merges |
|---|---|---|---|---|
| **`[LAW]`** | Adding/changing a business rule, a cloud privacy schema, or a legacy bug proof | `laws/`, `clouds/*/contract.*`, `tests/shadow-audit*` | App code (`syncs/`, `adapter.*`) | **Human Review Required** |
| **`[PLATFORM]`** | Changing secrets loading, log redaction, or who-can-do-what permissions | `platform/`, `domain/policies.*` | App code & laws | **Human + Security Review Required** |
| **`[IMPL]`** | Building a feature, fixing a bug, wiring adapters/fakes/routes | `syncs/`, pure `domain/`, `adapter`, `fake`, `surface/`, `harness.*` | **`laws/`, `platform/`, `policies.*`, `contract.*`** | **2-Min Check on `crux-board.html`** |
| **`[REFACTOR]`** | Cleaning up or speeding up internal code without changing behavior | Internal app code only | **`laws/`, `platform/`, `policies.*`, `contract.*`, `tests/**`, `harness.*`** | **0-Min Auto-Merge** *(when `crux diff` proves 0 change)* |
| **`[WIDGET]`** | Building or updating a zero-network UI widget | `surface/widgets/`, `surface/web/` | Backend, laws, permissions | **Visual Snapshot + Allowlist Check** |

```mermaid
flowchart LR
    PR["Pull Request Opened"] --> LOCK["Check PR Prefix & File Locks (crux pr-check)"]

    LOCK -->|"[LAW] (Rules & Privacy Schemas)"| H1["Mandatory Human Review"]
    LOCK -->|"[PLATFORM] (Secrets & Permissions)"| H2["Mandatory Human + Security Review"]
    LOCK -->|"[IMPL] (Features & Bugfixes)"| C1["12 Guardrails + 200 Bad-Day Sims + Visual Board"]
    LOCK -->|"[REFACTOR] (Tests & Harness LOCKED)"| C2["12 Guardrails + Stress Test + Compare vs main"]
    LOCK -->|"[WIDGET] (UI Widgets)"| C3["Zero-Network Allowlist + Text Fallback Check"]

    C1 -->|"100% Pass + 4/4 Attacks Blocked"| R1["2-Min Check on crux-board.html"]
    C2 -->|"0 Differences vs main (crux diff)"| R2["AUTO-MERGED (0 min Human Review)"]
    C2 -->|"Any Behavior Changed"| BLK["BLOCKED: Fix Bug or Change Prefix to [IMPL]"]
    C3 -->|"Allowlist & Text Mode OK"| R3["Visual Snapshot Check"]
```

<details>
<summary><strong>🎓 Theory & References: Anti-Reward-Hacking & Separation of Powers in Agentic Coding</strong></summary>

In AI safety literature, modifying the objective or test oracle to make an agent's output score higher is called **Reward Hacking** (or **Specification Gaming**). By enforcing mutually exclusive file-ownership contracts at Gate 1b (`crux pr-check`), the actor producing code (`[IMPL]`/`[REFACTOR]`) has zero write access to the specification (`laws/`, `policies.*`, `contract.*`) or verification harness (`tests/**`, `harness.*`).

- **References**:
  - Dario Amodei et al. (2016), *"Concrete Problems in AI Safety"*, arXiv:1606.06565 — [arxiv.org/abs/1606.06565](https://arxiv.org/abs/1606.06565).
  - Victoria Krakovna et al. (DeepMind, 2020), *"Specification Gaming: The Flip Side of AI Ingenuity"* — [deepmind.google](https://deepmind.google/discover/blog/specification-gaming-the-flip-side-of-ai-ingenuity/).

</details>

---

## 4. What `createCruxApp` Actually Does (Your App's Single Front Door)

Don't let the name *"micro-container"* scare you. There are **no decorators, no hidden dependency injection magic, and no heavy framework**.

`createCruxApp` (TS), `create_crux_app` (Python), and `CruxApp` (Rust) are just **one tiny ~50-line front door (`src/app.*`)** that acts like unskippable middleware for every command in your app:

1. **Step 1 — Permission Gate**: Before your code even runs, check *who is calling* (user, AI agent with approval token, verified webhook, or background job). Denied? Stop immediately and return a redacted audit log.
2. **Step 2 — Run Your Pure Workflow (`sync`)**: Compute the new state + the list of external API calls to make.
3. **Step 3 — Run Scoped Cloud Effects**: Block any call to an undeclared cloud; swap seamlessly between **Real SDKs in production** and **In-Memory Fakes during tests**.
4. **Step 4 — Auto-Scrub Secrets & PII**: Automatically mask every `pii` field (like `buyerEmail`) and `secret` field (like `webhookSecret`) in logs and analytics before anything leaves the app.

Because every piece is registered in that **one** `src/app.*` file, the exact same file powers **4 things with zero duplicate setup**:

```mermaid
flowchart LR
    subgraph DOOR["Your App's Single Front Door: src/app.* (~50 lines)"]
        APP["createCruxApp (clouds, permissions, workflows, laws, widgets)"]
    end

    subgraph PIPE["4 Unskippable Steps on Every app.dispatch(...) Call"]
        direction LR
        S1["1. Permission Check (Block by Default)"]
        S2["2. Pure Workflow Function (sync)"]
        S3["3. External Calls (Real API or Fast Fake)"]
        S4["4. Auto-Mask Emails & Secrets in Logs"]
        DENY["Stop Immediately + Redacted Audit Log"]
        S1 -->|"Denied"| DENY
        S1 -->|"Allowed"| S2 --> S3 --> S4
    end

    subgraph OUT["4 Things Generated From That One File"]
        direction TB
        O1["Live Production App (Real APIs + Safe Logs)"]
        O2["0.2s Stress Test & 7 Fake Hackers (crux verify)"]
        O3["Did Refactor Break Anything? Diff vs main (crux diff)"]
        O4["Visual Review Dashboard HTML (crux board)"]
    end

    APP -->|"Routes cannot bypass"| S1
    S4 --> O1
    APP -->|"Same code, fake clouds"| O2
    APP -->|"Compare main vs PR"| O3
    APP -->|"Export HTML board"| O4
```

### Real Code: `examples/ts/src/app.ts` (All Wiring Fits on One Screen)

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

<details>
<summary><strong>🎓 Theory & References: Flat Composition Root (Pure DI), Command Dispatcher & Fail-Safe Defaults</strong></summary>

`createCruxApp` implements **Pure Dependency Injection** (a single flat **Composition Root** with zero reflection, decorators, or effect monads) paired with an unbypassable **Command Dispatcher** (`ARCH-010`) and **Fail-Safe Default** authorization (`Principal = User | Agent | Webhook | System`):

- **Schema-Driven Information-Flow Redaction**: Merging `FIELD_CLASSIFICATIONS` across all registered clouds using strictest-wins precedence (`secret > pii > internal > public`, unknown keys fail-closed as `pii`) guarantees redaction is enforced once at the kernel boundary rather than manually in every handler.
- **References**:
  - Mark Seemann & Steven van Deursen, *Dependency Injection Principles, Practices, and Patterns* (Manning, 2019) — *Composition Root* & *Pure DI*.
  - Jerome H. Saltzer & Michael D. Schroeder (1975), *"The Protection of Information in Computer Systems"*, Proc. IEEE 63(9) — *Fail-Safe Defaults* & *Least Privilege*.
  - AWS Cedar Policy Language ([cedarpolicy.com](https://www.cedarpolicy.com/)) & OWASP LLM Top 10 *Excessive Agency* ([genai.owasp.org](https://genai.owasp.org/)).

</details>

---

## 5. How the Big Ideas Work (Plain English + Theory Dropdowns)

### A. Fast "200 Bad Days" Stress Test
Instead of writing 200 mocked unit tests, Crux runs your **real** code in memory against a fake internet driven by a single random number called a **seed** (`seed=1` to `seed=200`). Every bad day fires random actions, duplicate webhooks, timed-out Stripe calls, and hostile actors — and checks your plain-English laws after every step.
- **Why it's not flaky**: Same seed = **100% identical replay**. If `seed=4` catches a double-booking bug in CI, running `seed=4` on your laptop reproduces the exact crash every single time in 10 ms.

<details>
<summary><strong>🎓 Theory & References: Deterministic Simulation Testing (Chaos DST)</strong></summary>

Pioneered by **FoundationDB** and **TigerBeetle**, **Deterministic Simulation Testing** drives all scheduling, network drops, duplicate deliveries, and timeouts from a single seeded PRNG over a pure state machine so every distributed race condition is 100% reproducible forever.

- **References**: [FoundationDB Simulation & Testing](https://apple.github.io/foundationdb/testing.html) · Will Wilson ([Strange Loop 2014](https://www.youtube.com/watch?v=4fFDFbi3toc)) · TigerBeetle ([VOPR internals](https://github.com/tigerbeetle/tigerbeetle/blob/main/docs/internals/vopr.md)) · Claessen & Hughes, *QuickCheck* (ICFP 2000).

</details>

### B. Automatic "Did This Refactor Break Anything?" Check
Suppose an AI agent cleans up 600 lines of code in a `[REFACTOR]` PR. How do you know it didn't subtly break an edge case? Crux checks out `origin/main` in a clean temp folder, runs the **exact same 160 actions** on both versions, hashes the **entire** app state after every step, and compares them:

```mermaid
flowchart LR
    MAIN["Commit A: origin/main (extracted cleanly via git archive)"]
    PR["Commit B: Your PR Branch (600-line AI cleanup)"]
    RUN1["Run 160 deterministic actions -> hash FULL app state after each step"]
    RUN2["Run exact same 160 actions -> hash FULL app state after each step"]
    DIFF{"Compare Every Step's Before/After Hash"}
    OK["0 Differences Found -> AUTO-MERGE [REFACTOR] (0 min review)"]
    BAD["1+ Difference Found -> BLOCK PR & Print Exact Broken Step"]

    MAIN --> RUN1 --> DIFF
    PR --> RUN2 --> DIFF
    DIFF -->|"Identical"| OK
    DIFF -->|"Changed"| BAD
```

<details>
<summary><strong>🎓 Theory & References: Cross-Commit Behavioral Diff (∅), Observational Equivalence & Canonical State Fingerprints</strong></summary>

Crux performs a bounded **Observational Equivalence / Bisimulation** check between two labeled transition graphs extracted by deterministic BFS across `git archive <base>` and `HEAD`. State hashes use recursive **Canonical Serialization** (lexicographically sorted keys, `-0` normalization, no manual projection that can forget a new field) so `Diff == ∅` mathematically proves zero observable drift across all explored transitions.

- **References**: Robin Milner, *Communication and Concurrency* (1989) · Leslie Lamport, *Specifying Systems / TLA+* ([tla.html](https://lamport.azurewebsites.net/tla/tla.html)) · Gerard Holzmann, *The SPIN Model Checker* (2003) · IETF [RFC 8785 (JCS)](https://www.rfc-editor.org/rfc/rfc8785).

</details>

### C. Built-In Suite of 7 Fake Hackers
An AI agent writing tests often only tests the happy path (*"logged-in admin reserves a ticket"*), so security rules pass simply because nobody attacked them. Crux automatically checks that your simulation throws **all 4 hostile groups** at your app:
1. Someone from **another company** (`orgB` attacking `orgA`),
2. A **read-only viewer**,
3. A **rogue AI agent** (missing approval token, blank whitespace token `"   "`, or wrong scope),
4. A **fake webhook** (unverified signature or wrong provider).

If your tests forget any of the 4, CI fails automatically.

### D. Stripe Timeouts & Automatic Edge-Case Finder
When Stripe times out after 10 seconds, **you don't know if the customer's card was charged or not**. Crux makes your adapter explicitly return `ambiguous_timeout`, saves unfinished work with an `idempotencyKey`, and tests **both** outcomes (charged vs. dropped) under a background retry loop. `crux elicit` then flags weird sequences (*"What if a refund arrives while payment is still timed out?"*) so humans decide before prod.

<details>
<summary><strong>🎓 Theory & References: Adversarial Coverage Audits, Idempotent Reconciliation & Scenario Elicitation</strong></summary>

- **Adversarial Coverage Audit (`AdversarialPack`)**: Eliminates *vacuous truth* in security invariants by mechanically auditing that the simulation action stream contains all 4 canonical hostile principal classes.
- **Ambiguous Timeout Reconciliation**: Solves the practical SaaS form of the *Two Generals' Problem* using idempotent partner keys and level-triggered reconciliation loops.
- **Scenario Elicitation (`crux elicit`)**: Mines the reachable state graph for under-constrained multi-step interleavings (inspired by Alloy small-scope exploration and CEGAR).
- **References**: Stripe — [Idempotency Blog](https://stripe.com/blog/idempotency) · Pat Helland, *"Life Beyond Distributed Transactions"* (CIDR 2007) · Daniel Jackson, *Software Abstractions / Alloy* ([alloytools.org](https://alloytools.org/)) · Zeller et al., [*The Fuzzing Book*](https://www.fuzzingbook.org/).

</details>

### E. How the 4 Pillars Lock Together

```mermaid
flowchart TB
    subgraph HUMAN["What Humans Review (~15% Crux)"]
        direction LR
        H1["laws/ (Plain-English Rules)"]
        H2["domain/policies.* (Permissions)"]
        H3["clouds/*/contract.* (Privacy Tags)"]
        H4["platform/ & app.* (Secrets & Front Door)"]
    end

    subgraph LOOP["The 4 Interlocking Pillars"]
        direction TB
        P1["1. 6-Folder Layout & Tiny Front Door (src/app.*)"]
        P2["2. Block-by-Default Permissions & Auto PII/Secret Masking"]
        P3["3. Plain-English Rules, 0.2s Chaos Stress Test & PR Locks"]
        P4["4. Visual Review Board (crux board) & Safe UI Widgets"]
        P1 -->|"Keeps core pure so it runs in memory"| P2
        P2 -->|"Checks permissions & scrubs logs on every call"| P3
        P3 -->|"Proves code in ms & auto-merges safe refactors"| P4
        P4 -->|"Shows visual map, Permission Diff & edge cases"| P1
    end

    subgraph AUTO["Proved Automatically (~85% Code)"]
        direction LR
        A1["syncs/"]
        A2["domain/"]
        A3["clouds/*/adapter & fake"]
        A4["surface/"]
    end

    HUMAN -->|"Defines truth in rare [LAW] / [PLATFORM] PRs"| P1
    AUTO -->|"Proved in CI without line-by-line review"| P3
    P4 -->|"Edge cases become permanent rules"| HUMAN
```

---

## 6. The 12 Automated Guardrails (Plain English + CI Codes)

Instead of fragile text searches that break on comments, `crux lint` reads your real TypeScript, Python, or Rust code structure (just like a compiler does) and enforces **12 simple safety rules**. The short `ARCH-xxx` code is just a log ID printed if a check fails:

| Group | Plain-English Rule | CI Code | What It Blocks / Requires |
|---|---|---|---|
| **Secrets & Logs Safety** | **No Scattered Env Vars** | `ARCH-001` | Blocks `process.env` / `os.environ` / `std::env::var` outside `platform/secrets.*` |
| | **No Raw `console.log` / `print`** | `ARCH-002` | Blocks raw stdout logging everywhere outside `platform/telemetry.*` (stops email/token leaks) |
| | **No Admin DB Keys in User Routes** | `ARCH-006` | Keeps `SERVICE_ROLE` strictly inside `platform/secrets.*` and background `workers/reconciler*` |
| **Fast Stress-Test Purity** | **Never Pass on 0 Files** | `ARCH-000` | Fails CI if `--src-dir` matches `0` files (no silent false-green builds) |
| | **No Real Clocks / Random in Core** | `ARCH-003` | Bans `Date.now`, `Math.random`, `uuid4` in `syncs/` & `domain/` (keeps stress tests replayable) |
| | **No `fetch()` / SDKs in Core** | `ARCH-004` | Bans `fetch()`, `stripe`, `requests`, `reqwest` in `syncs/` & `domain/` |
| | **Keep Drawers Clean** | `ARCH-005` | Core logic cannot import adapters/fakes/secrets/UI; widgets cannot import backend code |
| **Privacy & Safe UI** | **Tag Every Field's Privacy** | `ARCH-007` | Every cloud `contract.*` must tag fields as `public \| internal \| pii \| secret` |
| | **Zero-Network Widgets + Text Mode** | `ARCH-008` | Every UI widget must list `allowedDomains` (usually `[]`) and support plain-text fallback |
| **Readable & Unskippable** | **Keep Business Laws Easy to Read** | `ARCH-009` | Keeps `laws/` crisp (`<= 20` lines/fn, max 2 nested `if`s, zero cryptic regexes, no `JSON.stringify`) |
| | **No Sneaking Past `src/app.*`** | `ARCH-010` | Routes & tools in `surface/` cannot call `syncs/` or `adapter` directly — must use `app.dispatch` |
| | **Keep `src/app.*` Tiny & Wiring-Only** | `ARCH-011` | Caps `src/app.*` at `<= 120` code lines with zero `for`/`while` loops, zero regexes, zero `fetch()` |

<details>
<summary><strong>🎓 Theory & References: Static AST Verification, Information-Flow Control & MCP Sandboxing</strong></summary>

Gate 1a parses native **Abstract Syntax Trees** (TypeScript Compiler API, Python stdlib `ast`, and a zero-crate comment/string-aware Rust lexical analyzer) to enforce:
- **Architectural Dependency Rules** (`ARCH-003..005`, `ARCH-010..011`) — similar in spirit to [ArchUnit](https://www.archunit.org/) and [dependency-cruiser](https://github.com/sverweij/dependency-cruiser).
- **Information-Flow Hygiene** (`ARCH-001`, `ARCH-002`, `ARCH-006`, `ARCH-007`) — lightweight static/dynamic enforcement of Denning & Denning's *Information Flow Lattice* (`CACM`, 1977).
- **Zero-Network UI Capability Sandboxing** (`ARCH-008`) — [Model Context Protocol](https://modelcontextprotocol.io/) + [W3C CSP3](https://www.w3.org/TR/CSP3/).

</details>

---

## 7. 30-Second Example: `ticket-box` (Identical in TS, Python & Rust)

All three languages include the **exact same** tiny box-office app (an event with `2` seats for `$50`) under [`examples/ts/`](./examples/ts/), [`examples/python/`](./examples/python/), and [`examples/rust/`](./examples/rust/):

* **2 Clouds**: `payments` (charge, refund, anonymize) + `notifications` (track event, purge user), tagging `buyerEmail` as `pii` and `webhookSecret` as `secret`.
* **4 Actions**: `ticket.reserve`, `ticket.refund` (AI agents need an explicit human `approvalToken`), `webhook.payment` (**only** real Stripe webhooks — even admins can't fake it), and `gdpr.anonymize` (all AI agents blocked).
* **4 Plain-English Rules**: *Never oversell seats*, *Paid or released after retry*, *No cross-company or rogue-AI actions*, *Never leak emails or secrets*.

```mermaid
sequenceDiagram
    participant Caller as User / Stripe Webhook / Rogue AI Agent
    participant App as src/app.* (4-Step Front Door)
    participant Pay as Payments Cloud
    participant Rec as Background Reconciler

    Note over Caller,Rec: 1. Stripe Times Out During ticket.reserve(t1)
    Caller->>App: dispatch(Owner, "ticket.reserve", t1)
    App->>App: Permission OK -> reserve seat t1 (pending)
    App->>Pay: createCharge (idempotencyKey = "charge:t1")
    Pay-->>App: TIMEOUT! (Card was charged, but our app timed out)
    App-->>Caller: Saved as pending (buyerEmail auto-masked in logs)
    Rec->>Pay: Retry with same idempotencyKey = "charge:t1"
    Pay-->>Rec: Already paid -> marked settled (zero double charge!)

    Note over Caller,Rec: 2. Stripe Sends the Same Webhook Twice
    Caller->>App: dispatch(VerifiedStripeWebhook, "webhook.payment", wh_1)
    App->>App: Permission OK -> ticket t1 confirmed
    Caller->>App: Duplicate webhook wh_1 arrives again
    App-->>Caller: Ignored cleanly (already processed)

    Note over Caller,Rec: 3. Rogue AI Agent Tries ticket.refund(t1) Without Human Approval
    Caller->>App: dispatch(AI Agent [no approvalToken], "ticket.refund", t1)
    App->>App: Step 1 Permission Gate -> DENIED (approval token required)
    App-->>Caller: Blocked! (Workflow & Stripe NEVER called; audit log redacted)
```

### Exact 3-Language Parity (`ticket-box`)

| Check | TypeScript ([`examples/ts/`](./examples/ts/)) | Python ([`examples/python/`](./examples/python/)) | Rust ([`examples/rust/`](./examples/rust/)) |
|---|---|---|---|
| **Front Door (`src/app.*`)** | `57` lines (`<= 120`) | `62` lines (`<= 120`) | `57` lines (`<= 120`) |
| **12 Automated Guardrails** | `16` files · `0` errors | `17` files · `0` errors | `27` files · `0` errors |
| **150 Bad-Day Stress Test (`clean`)** | `2,700` steps · `236` faults · `100%` | `2,700` steps · `236` faults · `100%` | `2,700` steps · `236` faults · `100%` |
| **4/4 Fake-Hacker Audit** | `4/4` (`100%`) | `4/4` (`100%`) | `4/4` (`100%`) |
| **Intentional Oversell Bug (`buggy_oversell`)** | Caught on `seed=4` | Caught on `seed=4` | Caught on `seed=4` |
| **Intentional Email Leak Bug (`buggy_leak`)** | Caught on `seed=1` | Caught on `seed=1` | Caught on `seed=1` |
| **Safe Cleanup (`refactored` vs `clean`)** | `0` diffs across `160` steps | `0` diffs across `160` steps | `0` diffs across `160` steps |

---

## 8. Try It in 60 Seconds

```bash
npm install
npm test          # Builds TS + Rust and runs all 50 TS, Python, and Rust tests

# 1. Run all 12 guardrails across TS, Python, and Rust
npm run lint:arch

# 2. Run 150 bad-day stress tests — then watch intentional bugs get caught in milliseconds!
npm run verify
node dist/src/cli.js verify --lang all --seeds 150 --variant buggy_oversell
node dist/src/cli.js verify --lang all --seeds 150 --variant buggy_leak

# 3. Compare refactored vs original (proves 0 behavior change) & find edge cases
npm run diff:demo
node dist/src/cli.js diff --lang all --mode behavior-change
npm run elicit:demo

# 4. Generate the visual HTML Review Board (open dist/crux-board-demo.html in any browser)
npm run board:demo

# 5. Create a fresh starter project in TS, Python, or Rust (shortcut: cx)
npx crux init ./my-service --lang ts
npx crux init ./my-worker --lang python
npx crux init ./my-engine --lang rust
```

### Exact Polyglot Parity (v3.0.0)

| Piece | TypeScript (`@vaubaan/crux`) | Python (`vaubaan-crux`, stdlib only) | Rust (`crux_rs`, `std` only, 0 crates) |
|---|---|---|---|
| **Front Door Micro-Kernel** | `src/core/runtime.ts` (`@vaubaan/crux/runtime`) | `python/crux_py/runtime.py` (`create_crux_app`) | `rust/crux_rs/src/runtime.rs` (`CruxApp`) |
| **Core Types** | `src/core/types.ts` (`@vaubaan/crux/core`) | `python/crux_py/core_types.py` | `rust/crux_rs/src/types.rs` |
| **12 Automated Guardrails** | `src/tools/ast-linter.ts` (`@vaubaan/crux/lint`) | `python/crux_py/ast_linter.py` (stdlib `ast`) | `rust/crux_rs/src/linter/` (`crux-rs-lint`) |
| **PR Category File Locks** | `src/tools/pr-contract.ts` (`@vaubaan/crux/pr-contract`) | shared (`.ts`, `.py`, `.rs`) | shared |
| **Fast Stress Test & Edge-Case Finder** | `src/tools/dst-engine.ts` (`@vaubaan/crux/dst`) | `python/crux_py/dst_engine.py` | `rust/crux_rs/src/dst_engine.rs` |
| **Cross-Commit Diff (`--git-base`)** | `src/tools/git-diff-runner.ts` (`@vaubaan/crux/git-diff`) | via `--harness` | via `cargo test` |
| **Visual Review Board + Permission Diff** | `src/tools/board-generator.ts` (`@vaubaan/crux/board`) | `app.export_board_snapshot()` | `app.evaluate_policy_matrix()` |
| **7 Fake Hackers + 4/4 Audit** | `src/tools/adversarial.ts` (`@vaubaan/crux/adversarial`) | `python/crux_py/adversarial.py` | `rust/crux_rs/src/adversarial.rs` |
| **Reference App (`ticket-box`)** | [`examples/ts/`](./examples/ts/) | [`examples/python/`](./examples/python/) | [`examples/rust/`](./examples/rust/) |

### TypeScript Package Exports (`@vaubaan/crux`)

```ts
import {
  createCruxApp, defineCloud, definePolicy, defineLaw,
  defineSync, defineWidget, defineSimulation, redactWithSchema,
} from '@vaubaan/crux/runtime';
import { generateCruxBoardHtml, runCruxBoard, computePolicyMatrixDiff } from '@vaubaan/crux/board';
import { canonicalFingerprint, runDstVerification, computeBehavioralDiff, elicitAmbiguousScenarios } from '@vaubaan/crux/dst';
import { runGitBehavioralDiff } from '@vaubaan/crux/git-diff';
import { AdversarialPack, adversarialPrincipals, auditAdversarialCoverage } from '@vaubaan/crux/adversarial';
import { runArchLint, runPolyglotArchLint } from '@vaubaan/crux/lint';
import { checkPrContract } from '@vaubaan/crux/pr-contract';
import type { CallOutcome, ExecutionContext, LawDefinition, Principal } from '@vaubaan/crux/core';
```

---

## 9. Migrating an Existing App With an AI Coding Agent

Don't rewrite your app from scratch. Point any coding agent (Antigravity, Claude Code, Codex, Cursor) directly at **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** (also bundled at `node_modules/@vaubaan/crux/skills/migrate-to-crux/SKILL.md` after `npm install -D @vaubaan/crux`):

> *Read `skills/migrate-to-crux/SKILL.md` from `@vaubaan/crux`. Migrate our single riskiest flow into an isolated `src/crux/` folder without breaking existing code, update our workflow (`AGENTS.md`, `WORKFLOW.md`, PR template, `CODEOWNERS` — respecting `@vaubaan/harness` if present), and speed up our CI/CD with `.github/workflows/crux-gates.yml`, `crux-board.html`, and auto-merge on safe `[REFACTOR]` PRs.*

<details>
<summary><strong>🎓 Theory & References: Incremental Legacy Migration (Strangler Fig Pattern)</strong></summary>

Scoping `crux lint --src-dir src/crux --exclude legacy/` operationalizes Martin Fowler's **Strangler Fig Application** pattern: a clean, verified core grows around the legacy system one bounded flow at a time, validated against production traffic via read-only *Shadow Audits* before retiring legacy routes.

- **References**: Martin Fowler (2004), *"Strangler Fig Application"* — [martinfowler.com/bliki/StranglerFigApplication.html](https://martinfowler.com/bliki/StranglerFigApplication.html).

</details>

### Further Reading

* **[`docs/CONCEPTS.md`](./docs/CONCEPTS.md)** — **Two-level concepts guide**: plain-English explanation + collapsible `🎓 Theory & References` for every idea in Crux.
* **[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)** — Technical deep dive with visual import DAG and internal `createCruxApp` pipeline diagrams.
* **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** — Step-by-step playbook for AI agents migrating an existing repo and speeding up CI.
* **[`WORKFLOW.md`](./WORKFLOW.md)** — Full team lifecycle (5 roles, 5 PR prefixes, 7 stages, CI/CD & prod feedback loop).
* **[`MIGRATION.md`](./MIGRATION.md)** — 5-stage gradual migration guide + CI cleanup checklist.
* **[`ARTICLE.md`](./ARTICLE.md)** — Essay on why AI-generated codebases need a new way to review software.
* **[`AGENTS.md`](./AGENTS.md)** — Short imperative rules for coding agents working in this repo.
* **[`LICENSE`](./LICENSE)** — MIT License.
