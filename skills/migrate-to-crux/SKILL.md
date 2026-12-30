---
name: migrate-to-crux
description: Step-by-step autonomous playbook for AI coding agents migrating an existing (brownfield) TypeScript, Python, or Rust repository to @vaubaan/crux v3.0 via Strangler Fig — rewiring the PR workflow and freeing/streamlining CI/CD with fast deterministic Crux gates, visual Review Board artifacts, and zero-review [REFACTOR] auto-merge.
---

# Agent Playbook: Migrating an Existing Repository to `@vaubaan/crux`

> **Review the crux. Prove the rest.**
> This skill is written for an AI coding agent executing inside an **existing production codebase** (TypeScript, Python, or Rust). Follow each phase in order, respect every guardrail, and **never attempt a big-bang rewrite**.

## Overview: Strangler Fig Migration & CI Liberation

```mermaid
flowchart LR
    P0["Phase 0: Audit & Governance Check (Detect Lang, CI, @vaubaan/harness)"]
    P1["Phase 1: Create src/crux/ Island + Shadow Audit (PR [LAW])"]
    P2["Phase 2: Pure Sync + Thin app.* + 100% Chaos DST (PR [IMPL])"]
    P3["Phase 3: Rewire Workflow (AGENTS.md, WORKFLOW.md, PR Template)"]
    P4["Phase 4: Free the CI (Drop Mock/Coverage Bloat, Add Gates, Unlock [REFACTOR] Auto-Merge)"]
    P5["Phase 5: Expand Island Flow-by-Flow & Retire Legacy Code"]

    P0 --> P1 --> P2 --> P3 --> P4 --> P5
```

---

## Hard Guardrails (NEVER Violate)

1. **No big-bang rewrite.** Migrate **one high-risk flow at a time** inside an isolated `src/crux/` Strangler Fig island while legacy routes keep running untouched.
2. **Respect `@vaubaan/harness` if present.** Check for `.harness-manifest.json` or a checksum header in `AGENTS.md`. If `@vaubaan/harness` governs the repo, **NEVER manually edit `AGENTS.md`** — place Crux agent rules in `docs/skills/crux.skill.md`, `docs/quality/code-quality.md`, and `docs/workflow/coding-workflow.md`, then run `npx vaubaan-harness lint`.
3. **Never weaken invariants or bypass linters.** Never add linter-ignore comments, never move magic regexes out of `laws/` into `app.*` or fakes, and never edit `laws/`, `platform/`, `domain/policies.*`, or `clouds/*/contract.*` inside an `[IMPL]` or `[REFACTOR]` PR.
4. **Never delete legacy tests blindly.** Only remove brittle mocked unit tests or demote slow E2E suites **after** the migrated flow passes `ARCH-000..011`, `100%` Chaos DST (`>= 150` seeds), `4/4` `AdversarialPack` coverage, and a green shadow audit.
5. **Surface legacy ambiguities instead of guessing.** Whenever legacy behavior contradicts clean invariants (for example, an unverified webhook or silent cross-tenant read), record it via a shadow audit test + `crux elicit` and ask the human maintainer to decide in the `[LAW]` PR.

---

## Phase 0 — Repository Audit (Read-Only, 5 Minutes)

Run these discovery commands before modifying any file:

```bash
# 1. Detect languages, package managers, and existing CI workflows
ls -la .github/workflows/ 2>/dev/null || true
ls -la package.json pyproject.toml Cargo.toml AGENTS.md CLAUDE.md .harness-manifest.json 2>/dev/null || true

# 2. Map raw environment reads and privileged SERVICE_ROLE credentials
rg -n "process\.env|os\.environ|os\.getenv|std::env::var" src/ app/ 2>/dev/null || true
rg -n "SERVICE_ROLE|serviceRoleKey|service_role_key" src/ app/ 2>/dev/null || true

# 3. Map external clouds, webhooks, and raw logging
rg -n "webhook|stripe|supabase|posthog|mux|s3|fetch\(|requests\.|reqwest" src/ app/ 2>/dev/null || true
rg -n "console\.(log|warn|error)|print\(|println!" src/ app/ 2>/dev/null || true
```

Pick **ONE pilot flow** with the highest pain/value ratio (typically: payment/billing webhooks, multi-tenant authorization, GDPR erasure, or an async worker). Do **not** touch unrelated modules yet.

---

## Phase 1 — Install `@vaubaan/crux` & Open the First `[LAW]` PR

### 1.1 Install the Crux runtime & CLI

- **TypeScript / Node.js 22+**:
  ```bash
  npm install -D @vaubaan/crux
  ```
- **Python 3.10+ (stdlib only, zero runtime dependencies)**:
  ```bash
  pip install -e ./path/to/crux/python   # or install vaubaan-crux
  ```
- **Rust 2021 (`std` only, zero external crates)**:
  ```toml
  # Cargo.toml
  [dependencies]
  crux_rs = { git = "https://github.com/vaubaan/crux", subdirectory = "rust/crux_rs" }
  ```

### 1.2 Create the `src/crux/` Strangler Fig Island

Create only the 6 canonical folders inside `src/crux/` (use `examples/ts`, `examples/python`, or `examples/rust` in `@vaubaan/crux` as the exact structural blueprint):

```text
src/crux/
├── app.{ts,py,rs}                  # Thin Composition Root (<= 120 code lines, ARCH-011)
├── harness.{ts,py,rs}              # initWorld + defineSimulation (Chaos DST + AdversarialPack)
├── platform/
│   ├── secrets.{ts,py,rs}          # SOLE env & SERVICE_ROLE holder (ARCH-001, ARCH-006)
│   └── telemetry.{ts,py,rs}        # SOLE structured redacted logger (ARCH-002)
├── clouds/<partner>/
│   ├── contract.{ts,py,rs}         # Abstract state + FIELD_CLASSIFICATIONS (ARCH-007)
│   ├── fake.{ts,py,rs}             # Deterministic in-memory twin for Chaos DST
│   └── adapter.{ts,py,rs}          # Live SDK wrapper returning CallOutcome (ok|rejected|ambiguous_timeout)
├── domain/
│   ├── policies.{ts,py,rs}         # Default-deny evaluatePolicy(principal, action, targetOrgId)
│   └── <model>.{ts,py,rs}          # Pure deterministic business logic (ARCH-003..005)
├── syncs/
│   └── <flow>.{ts,py,rs}           # Pure state transitions emitting typed critical/sink Effects
├── laws/
│   └── <flow>_laws.{ts,py,rs}      # Plain-English invariants (ARCH-009: <=20 L/fn, depth<=2, 0 regex)
└── surface/
    ├── <handler>.{ts,py,rs}        # Routes strictly via app.dispatch(...) (ARCH-010)
    └── widgets/<name>_widget.*     # Zero-network MCP widget (ARCH-008: allowedDomains + text fallback)
```

### 1.3 Write the `[LAW]` PR + Shadow Audit

1. Define `FIELD_CLASSIFICATIONS` (`public | internal | pii | secret`) in every `src/crux/clouds/*/contract.*`.
2. Write `src/crux/domain/policies.*` (default-deny: check `owner`, `member`, `agent` with `scopes` + non-empty trimmed `approvalToken`, verified `webhook` denying user spoofing, and `system`).
3. Write 3–5 plain-English laws in `src/crux/laws/*` obeying **`ARCH-009`** (`<= 20` non-empty code lines per function, control-flow depth `<= 2`, zero regexes, zero `JSON.stringify`).
4. Add `tests/shadow-audit-<flow>.test.*` running the new laws against the **existing legacy code** to prove real bugs (e.g., duplicate webhooks, missing signature check, cross-tenant leak, PII logged in cleartext). `crux pr-check --type LAW` explicitly permits `tests/shadow-audit*` files inside `[LAW]` PRs.

---

## Phase 2 — Implement Pure Sync, Thin `src/crux/app.*` & Prove 100% Chaos DST (`[IMPL]` PR)

1. Implement `src/crux/syncs/*`, `src/crux/clouds/*/fake.*`, `src/crux/clouds/*/adapter.*`, and `src/crux/harness.*` (using `defineSimulation(...)` + `adversarialPrincipals(...)` so all 4 adversarial classes are generated: cross-tenant actor, read-only viewer, unapproved/blank-token/wrong-scope AI agent, unverified/wrong-provider webhook).
2. Wire `src/crux/app.*` via `createCruxApp` / `create_crux_app` / `CruxApp::new` keeping it **strictly declarative and `<= 120` non-empty code lines** (`ARCH-011`, target `<= 70` lines).
3. Replace the legacy route handler body with a thin 15-line shell calling `app.dispatch(ctx, command, state)` (enforced by `ARCH-010`).
4. Verify ALL local gates before opening the PR:

```bash
# Gate 1a: Fail-closed AST/lexical boundary lint scoped to the Strangler Fig island
npx crux lint . --src-dir src/crux --exclude legacy/

# Gate 2: Chaos DST (150+ seeds) + 4/4 AdversarialPack coverage audit
npx crux verify . --app dist/src/crux/app.js --seeds 200

# Gate 3b & Visual Board: Elicit ambiguous edge cases & generate Review Board HTML
npx crux elicit . --app dist/src/crux/app.js
npx crux board . --app dist/src/crux/app.js --out crux-board.html
```

---

## Phase 3 — Modify the Repository Workflow

Update the repository's governance files so every human and AI coding agent follows the same rules going forward:

1. **PR Contract Template**: create `.github/PULL_REQUEST_TEMPLATE.md` requiring every PR title to start with one of the 5 prefixes:
   - `[LAW]` — Laws, cloud contracts (`FIELD_CLASSIFICATIONS`), shadow audits *(mandatory human review)*.
   - `[PLATFORM]` — `platform/secrets.*`, `platform/telemetry.*`, `domain/policies.*` *(mandatory human + security review)*.
   - `[IMPL]` — `syncs/`, pure `domain/`, `clouds/*/adapter|fake`, `surface/`, `harness.*` *(verified by `ARCH-000..011` + Chaos DST + `crux board`)*.
   - `[REFACTOR]` — Internal refactoring only (`laws/`, `platform/`, `policies.*`, `contract.*`, `tests/**`, and `harness.*` **strictly locked**) *(eligible for zero-human-review auto-merge when `BehavioralDiff == ∅`)*.
   - `[WIDGET]` — Headless MCP Widgets (`surface/widgets/**`, `ARCH-008` CSP & text fallback).
2. **Agent Instructions**:
   - **Standard repo**: add the Crux `ARCH-000..011` + anti-reward-hacking contract to `AGENTS.md` (and `CLAUDE.md` / `.cursorrules` if used, pointing to `AGENTS.md` and `WORKFLOW.md`).
   - **`@vaubaan/harness` repo**: do **not** edit `AGENTS.md`; write `docs/skills/crux.skill.md` and update `docs/workflow/coding-workflow.md` + `docs/quality/code-quality.md`, then verify `npx vaubaan-harness lint` exits with `0` errors.
3. **Copy `WORKFLOW.md`**: include a project-tailored `WORKFLOW.md` documenting the 5 actors and 7 stages.

---

## Phase 4 — Free & Streamline the CI/CD ("Libérer la CI")

Migrating to Crux should **make CI dramatically faster, calmer, and less bureaucratic** — NOT pile new slow jobs on top of old flaky ones. Apply this exact **Keep / Free / Add** matrix to `.github/workflows/`:

| Legacy CI Job | Action | Replacement in Crux CI |
|---|---|---|
| Typecheck / Build (`tsc`, `cargo check`, `mypy`) | **KEEP** | Fast compiler safety net |
| Secret scanner (`gitleaks` / GitHub Secret Scanning) | **KEEP** | Defense-in-depth alongside `ARCH-001` & `ARCH-006` |
| Brittle mock-heavy unit tests mirroring internal functions | **DELETE** *(per migrated flow)* | Replaced by **~50 ms Chaos DST (`crux verify`)** testing real `syncs/` + `policies` under 150+ chaos seeds & faults |
| Arbitrary `% line coverage` gate (e.g. `--coverageThreshold 85`) | **DELETE** | Replaced by **100% Law Survival + `4/4` Adversarial Coverage** (LLMs easily game line coverage; they cannot game Chaos DST + `AdversarialPack`) |
| Slow, flaky browser E2E suite blocking every PR commit | **DEMOTE** to nightly / post-merge smoke | Replaced on PRs by **headless MCP widget contract checks (`ARCH-008`)** + deterministic state snapshots |
| Mandatory human approval on pure internal refactors | **FREE (AUTO-MERGE)** | Unlocked when `crux pr-check --type REFACTOR` **AND** `crux diff --git-base origin/main --require-empty` prove `BehavioralDiff == ∅` |
| 1,000-line raw Git diff review on `[IMPL]` / `[LAW]` PRs | **UPGRADE** | Attach **`crux-board.html`** (SVG topology + live Security Matrix PR Diff + plain-English laws) as a PR artifact & summary |

### Ready-to-Use GitHub Actions Workflow (`.github/workflows/crux-gates.yml`)

Adapt the `SRC_DIR`, `APP_ENTRY`, and `BUILD_CMD` variables to your repository (start with `SRC_DIR: src/crux` during Strangler Fig migration, then switch to `SRC_DIR: src` once 100% migrated):

```yaml
name: Crux Verification Gates & Auto-Merge

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

permissions:
  contents: write
  pull-requests: write

env:
  SRC_DIR: src/crux                 # Expand to "src" once legacy is retired
  APP_ENTRY: dist/src/crux/app.js   # Compiled CruxApp composition root
  BUILD_CMD: npm run build

jobs:
  crux-gates:
    name: Crux Gates (ARCH-000..011 · PR Contract · Chaos DST · Board)
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - run: npm ci && ${{ env.BUILD_CMD }}

      # Gate 1a: Fail-closed AST purity, secrets, PII, readability & thin-root gate
      - name: Gate 1a — Crux Arch Linter (ARCH-000..011)
        run: npx crux lint . --src-dir "${{ env.SRC_DIR }}" --exclude legacy/

      # Gate 1b: Anti-Reward-Hacking PR Contract Gate
      - name: Gate 1b — Anti-Reward-Hacking PR Contract
        if: github.event_name == 'pull_request'
        id: pr_contract
        env:
          PR_TITLE: ${{ github.event.pull_request.title }}
        run: |
          PR_TYPE=$(echo "$PR_TITLE" | sed -n 's/^\[\([A-Z]*\)\].*/\1/p')
          if [ -z "$PR_TYPE" ]; then
            echo "PR title must start with [LAW], [PLATFORM], [IMPL], [REFACTOR], or [WIDGET]"
            exit 1
          fi
          echo "pr_type=$PR_TYPE" >> "$GITHUB_OUTPUT"
          FILES=$(git diff --name-only origin/main...HEAD | paste -sd, -)
          npx crux pr-check --type "$PR_TYPE" --src-dir "${{ env.SRC_DIR }}" --files "$FILES"

      # Gate 2: Fast In-Memory Chaos DST + 4/4 AdversarialPack Audit
      - name: Gate 2 — Chaos DST & Adversarial Coverage (200 seeds)
        run: npx crux verify . --app "${{ env.APP_ENTRY }}" --seeds 200

      # Gate 3a: Cross-Commit Behavioral Diff (blocks [REFACTOR] if any drift occurs)
      - name: Gate 3a — Cross-Commit Git Behavioral Diff
        if: github.event_name == 'pull_request' && steps.pr_contract.outputs.pr_type == 'REFACTOR'
        run: |
          npx crux diff . \
            --git-base origin/main \
            --app "${{ env.APP_ENTRY }}" \
            --build-cmd "${{ env.BUILD_CMD }}" \
            --require-empty

      # Gate 4: Turnkey Crux Review Board with Live Security Matrix PR Diff
      - name: Gate 4 — Generate Crux Review Board HTML
        if: github.event_name == 'pull_request'
        run: |
          npx crux board . \
            --app "${{ env.APP_ENTRY }}" \
            --git-base origin/main \
            --build-cmd "${{ env.BUILD_CMD }}" \
            --out crux-board.html

      - name: Upload Crux Review Board Artifact
        if: github.event_name == 'pull_request'
        uses: actions/upload-artifact@v4
        with:
          name: crux-review-board
          path: crux-board.html

      # Free Human Review: Auto-merge proven zero-drift [REFACTOR] PRs
      - name: Auto-Merge Zero-Drift [REFACTOR] PR
        if: github.event_name == 'pull_request' && steps.pr_contract.outputs.pr_type == 'REFACTOR'
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: gh pr merge --auto --squash "${{ github.event.pull_request.number }}"
```

> **Note on Branch Protection**: To make `[REFACTOR]` auto-merge work smoothly while keeping `[LAW]` and `[PLATFORM]` strictly human-reviewed, use `CODEOWNERS` on `src/crux/laws/**`, `src/crux/platform/**`, `src/crux/domain/policies.*`, and `src/crux/clouds/*/contract.*` rather than requiring manual approvals on every single file in the repository.

---

## Phase 5 — Progressive Expansion & Legacy Retirement

Repeat Phases 1–2 flow by flow until the legacy monolith disappears:
1. Move each remaining external integration into `src/crux/clouds/<partner>/` (`contract` + `fake` + `adapter`).
2. Centralize scattered `if (user.role === ...)` checks into `src/crux/domain/policies.*`.
3. Shrink `--exclude` rules in `.github/workflows/crux-gates.yml` after each migrated flow until `--src-dir src` covers 100% of the repo.
4. Delete superseded legacy route handlers and obsolete mock-heavy test files in a clean cleanup PR.

---

## Agent Final Verification Checklist

Before declaring a migration PR complete, confirm EVERY item below passes locally with exit code `0`:

- [ ] `npx crux lint . --src-dir <srcDir>` passes `ARCH-000..011` with **0 violations** (fail-closed, `filesChecked > 0`).
- [ ] `src/crux/app.{ts,py,rs}` is a thin wiring manifest (`<= 120` non-empty code lines, 0 loops, 0 regexes, 0 direct I/O).
- [ ] Every function in `src/crux/laws/**` obeys `ARCH-009` (`<= 20` lines, nesting `<= 2`, 0 magic regexes, 0 `JSON.stringify`).
- [ ] `npx crux verify . --app <compiledApp> --seeds 200` achieves **100% Chaos Survival** and **4/4 Adversarial Coverage**.
- [ ] `npx crux board . --app <compiledApp> --out crux-board.html` generates cleanly and shows expected `PERMIT` / `FORBID` cells (including `FORBID` on `webhook.*` for human users!).
- [ ] If `@vaubaan/harness` is present, `npx vaubaan-harness lint` exits with `0` errors and `0` warnings.
- [ ] Legacy CI bloat (mock-mirror unit tests for migrated flows, vanity `% coverage` gates, PR-blocking flaky E2E) has been cleaned up or demoted to nightly smoke, and `.github/workflows/crux-gates.yml` is wired with `[REFACTOR]` auto-merge.

---

## Mandatory Output: Before vs. After Migration Impact Report

Include this filled-in summary table in the migration PR description so maintainers immediately see the concrete review & CI liberation achieved:

```markdown
### Crux Migration Impact (Before vs. After)

| Metric | Before | After |
|---|---|---|
| **Human-reviewed surface for migrated flow** | `<N>` LOC across mixed routes/helpers | `<M>` LOC (`laws/` + `policies.*` + `contract.*` + `app.*`, `<pct>%` of flow) |
| **Hidden legacy bugs exposed by Shadow Audit** | Unknown | `<count>` bugs caught (`<list>`) |
| **Mock-mirror unit tests / coverage gates retired** | `<count>` brittle tests / `<X>%` coverage gate | Replaced by `<seeds>`-seed Chaos DST (`100%` survival, `4/4` adversarial) |
| **PR-blocking E2E & CI time** | `<old_minutes>` min | `<new_seconds>` s (`ARCH-000..011` + DST + `crux-board.html`) |
| **`[REFACTOR]` PR human review required** | Manual line-by-line approval | **0 min** (auto-merged when `Behavioral Diff == ∅`) |
| **Visual Review Cockpit** | Raw Git diff | Attached `crux-board.html` (SVG Topology + live Security Matrix PR Diff) |
```
