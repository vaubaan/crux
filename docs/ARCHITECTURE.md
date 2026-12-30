# `@vaubaan/crux` Architecture Deep Dive

> **Review the crux. Prove the rest.**

This guide is the technical reference for the **`@vaubaan/crux` v3.0** architecture across TypeScript (`@vaubaan/crux`), Python 3.10+ (`vaubaan-crux`, stdlib only), and Rust 2021 (`crux_rs`, `std` only). It explains:

1. How the **6-Folder Normal Form Import DAG** and rules `ARCH-000..011` physically prevent architectural drift.
2. What happens inside the flat **Composition Root Micro-Kernel** (`createCruxApp` / `create_crux_app` / `CruxApp`) across both Production and Chaos DST modes.
3. Why the **4 Pillars** interlock as a closed failure-neutralization system rather than an optional checklist.
4. How **Auto-Derived Canonical Fingerprints**, **Cross-Commit Behavioral Diff (`∅`)**, and **Domain-Agnostic Scenario Elicitation** work deterministically.

---

## 1. The 6-Folder Import DAG & Boundary Rules (`ARCH-000..011`)

Every Crux service organizes its code into six strictly bounded zones plus a thin declarative entry point (`src/app.{ts,py,rs}`) and optional privileged background workers (`src/workers/reconciler*`). The native AST/lexical linter (`crux lint`, Gate 1a) statically enforces both **allowed dependencies** (solid arrows) and **prohibited cross-zone shortcuts** (dashed `BLOCKED` arrows):

```mermaid
flowchart TD
    SURF["src/surface/ (MCP Tools, HTTP Shells, Zero-Network Widgets)"]
    APP["src/app.* (Thin Composition Root <= 120 lines, ARCH-011)"]
    SYNCS["src/syncs/ (Pure State Transitions + Typed Effects)"]
    DOM["src/domain/ (Pure Business Logic + policies.* Default-Deny)"]
    CONTRACT["src/clouds/*/contract.* (Abstract State + FIELD_CLASSIFICATIONS, ARCH-007)"]
    ADAPTER["src/clouds/*/adapter.* & fake.* (Live SDK I/O & In-Memory Fakes)"]
    SECRETS["src/platform/secrets.* (SOLE process.env & SERVICE_ROLE Holder, ARCH-001)"]
    TEL["src/platform/telemetry.* (SOLE Structured Redacted Logger, ARCH-002)"]
    LAWS["src/laws/ (Plain-English Invariants, ARCH-009)"]
    WORKERS["src/workers/reconciler* & system-* (Allowed SERVICE_ROLE Reconcilers, ARCH-006)"]

    SURF -->|"app.dispatch() ONLY"| APP
    APP -->|"wires"| SYNCS
    APP -->|"wires"| DOM
    APP -->|"wires"| CONTRACT
    APP -->|"wires"| LAWS
    APP -->|"wires widgets"| SURF
    SYNCS -->|"pure helpers & types"| DOM
    SYNCS -->|"contract types & field tags"| CONTRACT
    SYNCS -->|"allowlisted payload helper"| TEL
    ADAPTER -->|"implements"| CONTRACT
    ADAPTER -->|"scoped credentials"| SECRETS
    ADAPTER -->|"redacted telemetry"| TEL
    LAWS -->|"asserts domain state"| DOM
    LAWS -->|"inspects field tags"| CONTRACT
    WORKERS -->|"reconciles via"| APP
    WORKERS -->|"scoped system role"| SECRETS

    SURF -.->|"BLOCKED: ARCH-010 (No bypassing app.dispatch)"| SYNCS
    SURF -.->|"BLOCKED: ARCH-010 (No direct cloud SDK calls)"| ADAPTER
    SYNCS -.->|"BLOCKED: ARCH-005 (Pure core cannot touch adapter/fake)"| ADAPTER
    SYNCS -.->|"BLOCKED: ARCH-005 (No credential access in syncs)"| SECRETS
    DOM -.->|"BLOCKED: ARCH-005 (Domain cannot depend on syncs)"| SYNCS
    SURF -.->|"BLOCKED: ARCH-006 (No SERVICE_ROLE in user routes)"| SECRETS
    APP -.->|"BLOCKED: ARCH-011 (No direct SDK / fetch / loops in app.*)"| ADAPTER
```

### Zone-by-Zone Boundary Contract

| Zone | Human vs Mechanical | Allowed Dependencies | Forbidden Patterns & Enforced Rules |
|---|---|---|---|
| **`src/platform/`** | Human-reviewed (`[PLATFORM]`) | Language stdlib, core types | `platform/secrets.*` is the **only** file allowed to read `process.env` / `os.environ` / `std::env::var` (`ARCH-001`). `platform/telemetry.*` is the **only** file allowed to call `console.*` / `print()` / `println!` (`ARCH-002`). |
| **`src/clouds/*/contract.*`** | Human-reviewed (`[LAW]`) | Core types only | Must export `FIELD_CLASSIFICATIONS` classifying every field as `public \| internal \| pii \| secret` (`ARCH-007`). Zero SDK imports. |
| **`src/clouds/*/adapter.*` & `fake.*`** | Mechanically proved (`[IMPL]`) | Own `contract.*`, `platform/secrets.*`, `platform/telemetry.*` | Live SDK / HTTP calls live **only** in `adapter.*` and must return exhaustive `CallOutcome<T>` (`ok \| rejected \| ambiguous_timeout`). No raw `console.*` (`ARCH-002`). `fake.*` mirrors partner semantics deterministically in memory. |
| **`src/domain/`** | `policies.*` Human-reviewed (`[PLATFORM]`); rest Mechanical (`[IMPL]`) | Core types, own pure modules | Must stay 100% pure and deterministic: no `Date.now` / `Math.random` / `randomUUID` (`ARCH-003`), no `fetch()` or SDKs (`ARCH-004`), cannot import `syncs/`, `surface/`, `adapter`, `fake`, or `platform/secrets` (`ARCH-005`). |
| **`src/syncs/`** | Mechanically proved (`[IMPL]`, `[REFACTOR]`) | `domain/`, `clouds/*/contract.*`, `platform/telemetry.*` (allowlist helper) | Pure state transitions returning `{ status, reason, nextState, effects }`. Same purity bans as `domain/` (`ARCH-003`, `ARCH-004`, `ARCH-005`). Never executes I/O directly; emits typed `critical` or `sink` `Effect` values. |
| **`src/laws/`** | Human-reviewed (`[LAW]`) | `domain/`, `clouds/*/contract.*`, `core/runtime` | Strict **Human Surface Readability Gate (`ARCH-009`)**: `<= 20` non-empty code lines per function, max control-flow depth `<= 2` (excluding `else if`/`elif`), zero magic regexes, zero `JSON.stringify`. |
| **`src/surface/`** | Mechanically proved (`[IMPL]` / `[WIDGET]`) | `src/app.*`, `domain/` types, `surface/widgets/*` | **Container Boundary Gate (`ARCH-010`)**: cannot import `syncs/*` or `clouds/*/adapter` directly — must dispatch via `app.dispatch(...)`. Widgets in `surface/widgets/` must declare explicit CSP `allowedDomains` (empty `[]` = zero network) and `hasTextFallback: true` (`ARCH-008`), and cannot import `laws/`, `syncs/`, `secrets`, or `adapter` (`ARCH-005`). |
| **`src/app.{ts,py,rs}`** | Human-reviewed wiring | `core/runtime`, `clouds/*/contract.*`, `domain/`, `syncs/`, `laws/`, `surface/widgets/`, `harness` | **Thin Composition Root Gate (`ARCH-011`)**: `<= 120` non-empty code lines, zero imperative loops (`for`/`while`/`do`/`loop`), zero inline regexes, zero direct `fetch()` or external I/O/SDK imports. |

> **Fail-Closed Guarantee (`ARCH-000`)**: If `--src-dir` or `--exclude` matches `0` files, `crux lint` exits with error `ARCH-000`. A misconfigured CI path can never turn silently green.

---

## 2. Inside `createCruxApp` — Dual-Mode Execution & 4-Stage Pipeline

`createCruxApp` (`src/core/runtime.ts`), `create_crux_app` (`python/crux_py/runtime.py`), and `CruxApp` (`rust/crux_rs/src/runtime.rs`) implement one small, flat, zero-dependency immutable kernel. There is **no** reflection, **no** decorator metadata, **no** ambient singleton state, and **no** separate test wiring that can drift away from production.

Instead, the **exact same 4-stage dispatch kernel** executes in both Production Mode and Chaos DST Verification Mode — only the pluggable `executeEffect` backend swaps between live cloud adapters and deterministic in-memory fakes:

```mermaid
flowchart TB
    subgraph CONFIG["Single App Declaration: src/app.*"]
        CFG["createCruxApp(clouds, policy, syncs, laws, widgets, initState, simulation)"]
        SCHEMA["buildUnifiedSchema(clouds) -> Strictest FIELD_CLASSIFICATIONS (secret > pii > internal > public)"]
        CFG --> SCHEMA
    end

    subgraph KERNEL["Non-Bypassable 4-Stage Dispatch Kernel (app.dispatch)"]
        direction TB
        S1["Stage 1: Default-Deny Policy Gate — config.policy.evaluate(principal, action, targetOrgId)"]
        S1D["DENIED: Return untouched state + empty effects + schema-redacted denial record"]
        S2["Stage 2: Pure Sync Lookup & Execution — sync.run(state, payload, ctx)"]
        S3["Stage 3: Scoped Cloud Check & Sink Scrubbing — verify declaredClouds.has(eff.cloud) & redact sink payloads"]
        S4["Stage 4: Automatic Telemetry Redaction — redactWithSchema(dispatch + sink + sync.telemetry)"]

        S1 -->|"effect != permit"| S1D
        S1 -->|"effect == permit"| S2
        S2 -->|"nextState + typed Effect[]"| S3
        S3 -->|"safeEffects"| S4
    end

    subgraph PROD["Production Execution Backend"]
        PA["Live Cloud Adapters (clouds/*/adapter.* -> CallOutcome)"]
        PT["Structured Telemetry Sink (platform/telemetry.*)"]
        PR["Live Cron Reconciler (drains PendingObligation via idempotencyKey)"]
    end

    subgraph VERIFY["Zero-Duplication Verification & Governance Outputs"]
        V1["app.toSimulatableSystem() + In-Memory Fakes + Chaos Faults (duplicate_webhook, ambiguous_timeout)"]
        V2["app.verify() -> Chaos DST (150+ seeds) + AdversarialPack 4/4 Coverage Audit"]
        V3["app.evaluatePolicyMatrix() & crux diff --git-base -> Security Matrix PR Diff + Behavioral Diff"]
        V4["app.exportBoardSnapshot() -> crux board Self-Contained HTML Cockpit"]
    end

    CFG --> S1
    SCHEMA --> S3
    SCHEMA --> S4

    S3 -->|"Production executeEffect"| PA
    S4 -->|"RedactedTelemetryRecord[]"| PT
    PA --> PR

    S3 -->|"DST executeEffect + faultMode"| V1
    CFG --> V2
    V1 --> V2
    CFG --> V3
    V1 --> V3
    V2 --> V4
    V3 --> V4
```

### Step-by-Step Walkthrough of the 4 Stages

1. **Unified Data Schema Compilation (`buildUnifiedSchema`)**: At startup, `createCruxApp` merges `FIELD_CLASSIFICATIONS` from every declared cloud using **strictest-wins precedence** (`secret > pii > internal > public`). Unknown keys default to `pii` inside `redactWithSchema`, so an untagged field can never leak in cleartext.
2. **Stage 1 — Default-Deny Policy Gate**: Before looking up or calling any sync handler, `app.dispatch` runs `config.policy.evaluate(ctx.principal, command.action, command.targetOrgId)`. If the result is anything other than `{ effect: 'permit' }`, dispatch short-circuits immediately: state is never mutated, zero effects are emitted, and a schema-redacted denial telemetry record is returned.
3. **Stage 2 — Pure Sync Transition**: The registered `SyncDefinition` runs purely against `(state, payload, ctx)` and returns `{ status: 'applied' | 'denied' | 'deduped', reason, nextState, effects, telemetry }`. Because `ARCH-003` and `ARCH-004` forbid clocks, RNG, and network calls inside `syncs/`, the sync produces identical outputs in production and in Chaos DST.
4. **Stage 3 — Scoped Cloud Effect & Sink Scrubbing**: For every emitted `Effect`:
   * If `eff.kind === 'sink'`, `createCruxApp` automatically scrubs `eff.payload` through `redactWithSchema(eff.payload, fieldSchema)` before forwarding it.
   * Before invoking `executeEffect`, `createCruxApp` asserts `declaredClouds.has(eff.cloud)` — an undeclared cloud call throws immediately, stopping shadow integrations at the runtime boundary.
   * `critical` effects carry `{ obligationId, idempotencyKey, metadata: { traceId, env, idempotencyKey, orgId }, version }` so live adapters and DST fakes both settle obligations idempotently after `ambiguous_timeout`.
5. **Stage 4 — Automatic Telemetry Redaction**: Every dispatch record, sink record, and custom sync telemetry entry is passed through `redactWithSchema`: `secret` fields become `"[REDACTED_SECRET]"`, `pii` strings become `"[REDACTED_PII:<len>ch]"`, and only `public` / `internal` fields pass through unaltered.

### Exact Code Excerpt: Thin Composition Root (`examples/ts/src/app.ts`)

Notice how `examples/ts/src/app.ts` is 52 total lines (well under the `ARCH-011` cap of 120 lines), contains zero loops or SDK imports, and declares the entire `ticket-box` service in one readable block:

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

export const app = createApp();
export default app;
```

Because every verification command consumes `app` directly (`crux verify --app`, `crux diff --git-base main --app`, `crux elicit --app`, `crux board --app`), **testing cannot diverge from production wiring**:

* `app.evaluatePolicyMatrix()` evaluates all **11 canonical actors** (4 trusted: `owner`, `approvedAgent`, `verifiedWebhook`, `system` + 7 adversarial from `AdversarialPack`: `crossTenantAttacker`, `readOnlyViewer`, `unapprovedAgent`, `blankTokenAgent`, `wrongScopeAgent`, `unverifiedWebhook`, `wrongProviderWebhook`) across every declared action.
* `app.verify()` runs multi-seed Chaos DST (`runDstVerification`) **and** mechanically audits the generated action stream via `auditAdversarialCoverage` to guarantee `4/4` adversarial coverage (`cross_tenant_actor`, `unapproved_or_blank_agent`, `unverified_or_wrong_webhook`, `readonly_viewer`).
* `app.exportBoardSnapshot()` + `crux board --git-base main` computes live `PolicyMatrixDiff` cells (`🛡️ FORBID (← PERMIT)` hardened vs `⚠️ PERMIT (← FORBID)` widened) alongside the SVG topology, `FIELD_CLASSIFICATIONS`, `ARCH-009` law cards, MCP widget manifests, and Behavioral Diff.

---

## 3. Why the 4 Pillars Form a Closed System

Post-AI engineering fails in five predictable ways. Each of Crux's 4 Pillars neutralizes a specific failure mode, and their outputs feed each other into a closed loop:

```mermaid
flowchart LR
    subgraph FAIL["5 Existential Post-AI Failure Modes"]
        direction TB
        F1["Vibe-Coding Spaghetti & Hidden I/O / Clocks"]
        F2["AI Agent Privilege Escalation & Spoofed Webhooks"]
        F3["Silent PII / Secret Leaks in Logs & Analytics"]
        F4["Reward-Hacking Tests & Unhandled Distributed Faults"]
        F5["Rubber-Stamp 800-Line PR Reviews & Spec Ambiguity"]
    end

    subgraph PILLARS["Interlocking 4-Pillar Defenses"]
        direction TB
        P1["Pillar 1: 6-Folder Normal Form + Thin Root (ARCH-000..011)"]
        P2A["Pillar 2a: Default-Deny Principal Union + Stage 1 Policy Gate"]
        P2B["Pillar 2b: FIELD_CLASSIFICATIONS + ARCH-002 + Auto-Redaction"]
        P3["Pillar 3: ARCH-009 Laws + Chaos DST + AdversarialPack + PR Contract Gate"]
        P4["Pillar 4: crux board + Security Matrix PR Diff + Scenario Elicitation"]
    end

    subgraph CLOSED["Closed Verification Outcome"]
        OUT["Human Reviews ~15% Crux -> Mechanical Gates Prove ~85% Impl -> Prod Traces Feed New Laws"]
    end

    F1 -->|"Neutralized by"| P1
    F2 -->|"Neutralized by"| P2A
    F3 -->|"Neutralized by"| P2B
    F4 -->|"Neutralized by"| P3
    F5 -->|"Neutralized by"| P4

    P1 --> OUT
    P2A --> OUT
    P2B --> OUT
    P3 --> OUT
    P4 --> OUT
    OUT -.->|"New invariants via PR [LAW]"| P3
```

### Exact Code Excerpt: Plain-English Laws Enforced by `ARCH-009` (`examples/ts/src/laws/ticket_laws.ts`)

Why does `ARCH-009` exist? If an AI agent writes a 120-line invariant full of nested loops, regexes, and `JSON.stringify`, humans stop reading the laws — collapsing the ~15% crux back into unreviewable code. `ARCH-009` guarantees that every law in `src/laws/` stays as crisp and readable as the actual `ticket-box` laws below:

```ts
export function checkNoOverselling(world: TicketWorld): true | string {
  const active = countActiveTickets(world);
  if (active > world.event.capacity) return `Oversold: ${active} active tickets > capacity ${world.event.capacity}`;
  return true;
}

export function checkPaidOrReleased(world: TicketWorld): true | string {
  const pending = world.obligations.filter((o) => o.status === 'pending').length;
  if (pending > 0) return `Liveness: ${pending} pending obligation(s) remain`;
  const err = Object.values(world.tickets).map((t) => checkTicketSettlement(t, world)).find(Boolean);
  return err ?? true;
}

export function checkTenantAndAgentIsolation(world: TicketWorld): true | string {
  if (world.securityViolations.length > 0) return `Security violation: ${world.securityViolations[0]}`;
  const foreign = Object.values(world.tickets).find((t) => t.orgId !== world.event.orgId);
  return foreign ? `Cross-tenant ticket ${foreign.ticketId} belongs to ${foreign.orgId}` : true;
}

export function checkZeroPiiOrSecretLeak(world: TicketWorld): true | string {
  const notifLeak = world.notifications.events.map((e) => findPayloadLeak(e.payload, world.knownSensitiveValues)).find(Boolean);
  if (notifLeak) return `Notification leak: ${notifLeak}`;
  const telLeak = world.telemetry.map((r) => findPayloadLeak(r.payload, world.knownSensitiveValues)).find(Boolean);
  if (telLeak) return `Telemetry leak: ${telLeak}`;
  return checkAnonymizedBuyers(world) ?? true;
}
```

And every law is registered declaratively with `defineLaw` so `crux verify` knows **when** to assert it:
* **`security` laws** run after **every single step** (never temporarily violated, even mid-flight!).
* **`liveness` laws** run after each `reconcile()` tick (proving zero stuck `pending` obligations).
* **`safety` and `gdpr` laws** run once settled (proving capacity bounds and zero residual PII or leaked secrets).

---

## 4. Canonical State Fingerprints, Behavioral Diff `∅` & Scenario Elicitation

Traditional test suites cannot prove that a refactor preserved behavior across all reachable states — and hand-written state serializers frequently forget newly added fields, creating blind spots. Crux eliminates both problems through **auto-derived canonical fingerprints** and **cross-commit BFS state-graph diffing**:

```mermaid
flowchart LR
    subgraph BASE["Base Ref (e.g. main via isolated git archive)"]
        B1["Load Base CruxApp (withGitBaseArchive)"]
        B2["Deterministic BFS State Exploration (maxDepth, maxStates)"]
        B3["Auto-Derived canonicalFingerprint(world) -> Base Edge Set"]
        B1 --> B2 --> B3
    end

    subgraph HEAD["Candidate PR (HEAD)"]
        H1["Load Candidate CruxApp"]
        H2["Deterministic BFS State Exploration (Replay From initWorld)"]
        H3["Auto-Derived canonicalFingerprint(world) -> Candidate Edge Set"]
        H1 --> H2 --> H3
    end

    DIFF["Symmetric Edge Set Diff: (fromFp, action, outcome, toFp)"]
    EMPTY["Behavioral Diff == Empty (Added = 0, Removed = 0)"]
    CHANGED["Behavioral Diff != Empty (Added / Removed Transitions)"]
    AUTO["PR [REFACTOR]: Zero-Review Auto-Merge Eligible"]
    BOARD["PR [IMPL]: Highlighted in crux board + Policy Matrix Diff"]
    ELICIT["Gate 3b: elicitAmbiguousScenarios (Novel Fault / Boundary Interleavings)"]
    HUMAN["Human Classifies Allowed / Forbidden -> Permanent Law in src/laws/"]

    B3 --> DIFF
    H3 --> DIFF
    DIFF -->|"0 added & 0 removed"| EMPTY --> AUTO
    DIFF -->|"transitions changed"| CHANGED --> BOARD
    H2 -->|"Seeded chaos walks + interest signals"| ELICIT --> HUMAN
```

### How Auto-Derived Canonical Fingerprints Work (Zero Forgotten Fields)

When a `SimulatableSystem` omits a custom `fingerprint` function (or via `createCruxApp`'s default), Crux recursively serializes the **entire world state tree** deterministically across all three languages:

* **TypeScript (`canonicalFingerprint`)**: Alphabetically sorts all plain/class object keys; canonically sorts `Map` entries and `Set` values; preserves `Array` order; handles `Date` (ISO-8601), `bigint` (`"123n"`), `NaN` / `Infinity` / `-Infinity`, normalizes `-0` to `0`, serializes `TypedArray` bytes, and safely detects cycles (`"[Circular]"`) without collapsing shared DAG subtrees.
* **Python (`canonical_fingerprint`)**: Deterministically serializes dataclasses, dicts (sorted keys), sets (sorted elements), tuples/lists, enums, and numeric edge cases using Python stdlib only.
* **Rust (`canonical_debug_fingerprint`)**: Deterministically hashes/serializes structured world state via `std` `BTreeMap`-ordered canonical debug representation with zero external crates.

Because every field in `world` enters `fromFingerprint` and `toFingerprint`, adding an accidental side effect or dropping a cleanup field immediately changes at least one transition edge `fromFp --[action => outcome]--> toFp` — turning `BehavioralDiffEmpty` from `true` to `false`.

### How Cross-Commit Git Behavioral Diff (`--git-base`) Works

Running `crux diff . --git-base main --app dist/src/app.js --require-empty`:

1. Exports the `main` tree cleanly via `git archive` into an isolated temporary workspace (never polluting the developer's working directory or git index).
2. Builds `base` (when needed via `--build-cmd` or auto-detected `package.json`) and dynamically imports the compiled `CruxApp` from both `base` and `HEAD`.
3. Runs `computeBehavioralDiff(baseApp.toSimulatableSystem(), headApp.toSimulatableSystem())` using clean replay from `initWorld()` at every BFS node (requiring zero custom `clone()` method).
4. Exits non-zero if `--require-empty` is set and any transition was added or removed — blocking `[REFACTOR]` PRs that accidentally alter behavior.

### How Domain-Agnostic Scenario Elicitation (`crux elicit`) Works

Laws catch what you *already thought to forbid*; **Scenario Elicitation** (`elicitAmbiguousScenarios`, Gate 3b) surfaces what you *haven't thought of yet*. Using seeded chaos walks and a domain-agnostic signal set (faults injected, `denied`, `conflict`, `pending`, `reconcil`, `compensat`, `disconnect`, `timeout`, `webhook`, `agent`, `delete`, `erase`, plus optional custom predicates), Crux discovers compact 2-to-5-step interleavings not yet listed in `knownScenarioSignatures` and presents them as concrete `Allowed / Forbidden` questions in the Review Board. Each human answer turns directly into a permanent test/law — closing the loop between human product judgment and mechanical proof.
