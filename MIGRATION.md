# MIGRATION.md — Migrer un Projet Existant (Brownfield) sans Big Bang

> **Review the crux. Prove the rest.**
> On ne réécrit **jamais** une application en production de zéro. Ce guide explique comment migrer incrémentalement une stack réelle existante (ex. **Next.js / Vercel + Supabase + Stripe + Video Host + scripts Excel + PostHog**) vers la **Forme Normale `crux`** par motif *Strangler Fig*, en livrant de la valeur dès la première semaine.
>
> **Pour un agent IA de code (Antigravity, Claude Code, Codex, Cursor)** : suivez directement le playbook autonome pas-à-pas dans **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** (audit, îlot `src/crux/`, refonte du workflow, libération de la CI et YAML GitHub Actions clé-en-main).

---

## Vue d'ensemble — Trajectoire Strangler Fig en 5 Paliers

```mermaid
flowchart LR
    LEG["Monolithe Legacy (Next.js / Supabase / Stripe / Scripts)"]
    P0["Palier 0 (Jour 1) : Ilot src/crux/ + Gate 1a Scope (--src-dir src/crux)"]
    P1["Palier 1 (Semaine 1) : Shadow Audit Prod + Flux Pilote & src/crux/app.ts"]
    P2["Palier 2 (Semaines 2-3) : Contrats PR + Calculs Purs + Behavioral Diff"]
    P3["Palier 3 (Semaine 4) : Policies/RLS + Reconciler Actif + Drift Control"]
    P4["Palier 4 (Mois 2+) : Surface Headless MCP Apps & Retrait du Legacy"]

    SHADOW["Audit Lecture Seule & Dual-Write Diff (Zero Risque Prod)"]
    RET["Legacy Archive : 100% des Flux Sous Forme Normale Crux"]

    LEG -->|"Audit 1 h (5 foyers de risque)"| P0
    P0 -->|"Coquille HTTP 15 lignes -> app.dispatch()"| P1
    P1 -->|"PR [LAW] + shadow-audit*.test.* + 100% DST"| P2
    P2 -->|"crux pr-check + crux diff --git-base main"| P3
    P3 -->|"RLS >= Policies + Shadow Replay quotidien"| P4
    P4 --> RET

    LEG -.->|"Webhooks & etats reels compares en Shadow Mode"| SHADOW
    SHADOW -.->|"Detecte les bugs prod des la semaine 1"| P1
    P2 -.->|"Refactors auto-mergeables (Behavioral Diff == Vide)"| P3
```

---

## 1. Audit Express Avant Migration (1 heure)

Avant d'écrire une ligne de code, cartographier les **5 foyers de risque actuels** dans le repo legacy :

1. **Cartographie des secrets (`process.env`)** :
   ```bash
   rg "process\.env\." src/ app/
   rg "SERVICE_ROLE" src/ app/
   ```
   Identifier chaque endroit où la clé `SUPABASE_SERVICE_ROLE_KEY` est utilisée dans une route appelée par un utilisateur.
2. **Cartographie des appels partenaires async** : lister tous les webhooks entrants (`app/api/webhooks/**`) et les appels sortants longs (Stripe, Mux/CF Stream, worker Excel, emails). Noter lesquels n'ont ni clé d'idempotence ni gestion de timeout ambigu.
3. **Cartographie des logiques pures noyées dans la glue** : repérer les calculs métier critiques (ex. parsing Excel, calculs TVA/facturation, droits d'accès) mélangés avec `fetch()`, Supabase client ou Next.js `req/res`.
4. **Inventaire des surfaces UI** : classer les pages existantes en :
   * **90 % CRUD générique** (listes, filtres, fiches simples) → futures cibles MCP Tools / A2UI.
   * **10 % expériences riches non triviales** (lecteur vidéo, éditeur/diff Excel, checkout) → futurs widgets MCP Apps (`ui://`).
5. **Choix de la Tête de Pont (Flux Pilote)** : choisir **un seul flux à forte douleur** (recommandé : **Stripe Webhooks ↔ Accès Supabase** ou **Cycle de vie Cours ↔ Video Host**).

---

## 2. Les 5 Paliers de Migration (Strangler Fig)

### Palier 0 — Préparer le Terrain sans Casser le Legacy (Jour 1)
* Créer les 6 dossiers à côté du legacy : `src/crux/{platform,clouds,syncs,domain,laws,surface}` (ou directement `src/` si l'app vit dans `app/`).
* Créer `src/crux/platform/secrets.ts`, `src/crux/platform/context.ts` et `src/crux/platform/telemetry.ts`.
* Activer la CI Gate 1a **scopée sur la nouvelle zone** avec `--src-dir` et/ou `--exclude` (le linter échoue en mode *fail-closed* `ARCH-000` si `0` fichier correspond, ce qui élimine les faux-verts silencieux en CI) :
  ```bash
  # Option A (Strangler Fig isolé sous src/crux/) :
  npx crux lint . --src-dir src/crux

  # Option B (coexistence dans src/ en excluant explicitement le legacy) :
  npx crux lint . --src-dir src --exclude legacy/ --exclude "*.legacy.ts"
  ```

> [!WARNING]
> **Coexistence with `@vaubaan/harness` (`@vaubaan/harness@3.0.1`)**
> Si votre dépôt utilise `@vaubaan/harness`, **NE MODIFIEZ JAMAIS MANUELLEMENT** le fichier `AGENTS.md` (ni aucun autre fichier protégé par checksum dans `.harness-manifest.json`), sous peine de casser la vérification d'intégrité du harness.
> Placez les règles opérationnelles `crux` dans les emplacements extensibles dédiés du harness :
> * `docs/skills/*.skill.md` (ex. `docs/skills/crux-gates.skill.md` pour les commandes `crux lint`, `crux pr-check`, `crux verify --app`, `crux board --git-base`)
> * `docs/quality/code-quality.md` (règles `ARCH-000..010`, interdiction `console.*` hors `platform/telemetry.ts`, isolation `SERVICE_ROLE`, lisibilité `src/laws/` `ARCH-009`, barrière `src/surface/` → `app.dispatch` `ARCH-010`)
> * `docs/workflow/coding-workflow.md` (contrats de PR `[LAW]`, `[PLATFORM]`, `[IMPL]`, `[REFACTOR]`, `[WIDGET]`)

### Palier 1 — Capturer le Flux Pilote en *Shadow Mode* (Semaine 1)
Objectif : prouver la valeur en attrapant **des bugs déjà présents en production** sans toucher au chemin critique.
1. Écrire `src/crux/clouds/stripe/contract.ts` (avec `FIELD_CLASSIFICATIONS` PII/secret) + `src/crux/clouds/stripe/fake.ts`.
2. Écrire 3 invariants lisibles en langage clair dans `src/crux/laws/billing.laws.ts` (ex. `access_matches_stripe`, `all_obligations_settle`), contraints mécaniquement par `ARCH-009` (≤ 20 lignes non vides/fonction, imbrication ≤ 2, zéro regex magique, zéro `JSON.stringify`).
   * **Astuce Brownfield (`[LAW]` PR)** : `crux pr-check --type LAW` autorise l'ajout de `tests/shadow-audit*.test.*` (ou `tests/shadow_audit*`) dans la même PR `[LAW]` afin de prouver immédiatement que la nouvelle loi reproduit un bug réel du code legacy !
3. **Brancher le Reconciler en lecture seule (*Shadow Audit*)** contre la vraie production :
   * Le job lit les abonnements Stripe réels et les droits Supabase réels, évalue `access_matches_stripe`, et **logge uniquement les écarts** via `platform/telemetry.ts` sans rien muter.
   * *Résultat habituel* : dès le jour 2, on découvre 5 à 30 comptes déjà désynchronisés en prod par d'anciens webhooks perdus ou arrivés dans le désordre !
4. Assembler le **Composition Root plat `src/crux/app.ts`** via `createCruxApp(...)` (`crux/runtime`) en incluant obligatoirement le **Minimum Adversarial Action Set** ci-dessous (zéro fichier harness séparé requis !) :

   #### Checklist Obligatoire — Minimum Adversarial Action Set (Palier 1)
   Tout Composition Root / harness DST soumis à `crux verify` doit générer au minimum ces 5 classes d'actions hostiles / de panne :
   - [ ] **Cross-tenant actor** : utilisateur ou agent de `orgB` tentant de lire/muter une ressource appartenant à `orgA` (prouve `tenant_isolation`).
   - [ ] **Unapproved agent + blank token** : `actor: 'agent'` sans `approvalToken` (et avec `approvalToken: ""` / whitespace-only) tentant une action sensible (`delete`, `refund`, `erase`).
   - [ ] **Duplicate webhooks** : rejeu immédiat et hors-ordre du même `eventId` partenaire (`faultMode: 'duplicate_webhook'`).
   - [ ] **`ambiguous_timeout`** : appel partenaire qui timeout côté appelant après avoir **commité** côté partenaire (`ambiguous_timeout_succeeded`) **ET** après avoir **échoué** côté partenaire (`ambiguous_timeout_failed`), résolu par clé d'idempotence + reconciler.
   - [ ] **Mid-flight resource deletion / hardware disconnect** : suppression de la ressource parente (ex. cours supprimé pendant vidéo en `preparing`) ou déconnexion matérielle en plein vol (ex. `usb_disconnect` / `device_unplug` sur un pipeline temps réel).

5. Extraire la logique du webhook handler legacy (`app/api/webhooks/stripe/route.ts`) dans `src/crux/syncs/billing.sync.ts` (pur, idempotent, indépendant de l'ordre des événements) et prouver **100 % de Chaos Survival** directement sur `src/crux/app.ts` :
   ```bash
   npx crux verify . --app ./dist/src/crux/app.js --seeds 200
   npx crux elicit . --app ./dist/src/crux/app.js
   npx crux board . --app ./dist/src/crux/app.js --out crux-board.html
   ```
6. Faire appeler `app.dispatch(...)` (`src/crux/app.ts`) depuis la route Next.js legacy, qui devient une simple coquille de 15 lignes (vérif signature raw-body → construction `ExecutionContext` → `app.dispatch(...)`, protégé par `ARCH-002` et `ARCH-010`).

### Palier 2 — Installer les Contrats de PR & Extraire les Calculs Purs (Semaines 2–3)
1. Activer `crux pr-check` en CI (`[LAW]`, `[PLATFORM]`, `[IMPL]`, `[REFACTOR]`, `[WIDGET]`) :
   * Plus aucun agent IA ne peut toucher aux lois ou contrats pendant une feature `[IMPL]`.
   * Les PR `[REFACTOR]` (auto-mergeables) sont verrouillées contre toute modification de `tests/**` et `src/harness.{ts,py,rs}` (`ANTI-REWARD-HACKING BLOCK`).
2. Migrer le deuxième flux douloureux (**Video Host** ou **Worker Excel**) :
   * Pour Excel : extraire d'abord la fonction pure `transformWorkbookRows` dans `domain/excelEngine.ts`, récupérer 15 à 30 vrais fichiers clients anonymisés comme **Golden Datasets**, puis encadrer le job async dans `syncs/excel.sync.ts`.
3. Activer `crux diff . --git-base main --app ./dist/src/crux/app.js --require-empty` et `crux board . --git-base main --app ./dist/src/crux/app.js` en CI : tout nettoyage interne du code migré passe désormais en `PR [REFACTOR]` prouvée `Behavioral Diff == ∅` avec matrice de sécurité PR Diff visuelle.

### Palier 3 — Sécurité, Identités, Telemetry & Drift Control (Semaine 4)
1. Centraliser tous les `if (user.role === ...)` éparpillés dans `domain/policies.ts` (default-deny).
2. Ajouter le test de Porte 5 sur Supabase Branching : prouver que les règles **RLS Postgres** ne laissent passer aucune action interdite par `domain/policies.ts`.
3. Migrer progressivement chaque `process.env` legacy vers `platform/secrets.ts` et **éradiquer `SUPABASE_SERVICE_ROLE_KEY`** des routes utilisateurs (désormais bloqué strictement par `ARCH-006` hors `platform/secrets.*`, `workers/reconciler*` et `workers/system-*`).
4. Basculer le Reconciler du mode *Shadow* vers le mode **Réparation Idempotente** + activer le **Shadow Replay** quotidien de webhooks anonymisés pour surveiller le *Cloud Fidelity Score*.
5. Déplacer les appels `posthog.capture()` / analytics éparpillés vers `clouds/analytics/` (`Sink` best-effort) + `syncs/tracking.sync.ts` soumis à `invariant("no_tracking_without_consent")`.

### Palier 4 — Convergence Surface Headless & MCP Apps (Mois 2+)
1. Exposer les actions de `syncs/` en **MCP Tools typés** (`surface/tools/`) en réutilisant exactement les mêmes `ExecutionContext`, `Principal` (avec délégation `actor: 'agent'` + `approvalToken`) et `domain/policies.ts`.
2. Isoler les 3 à 5 écrans complexes à forte valeur ergonomique (lecteur vidéo, inspecteur Excel, checkout) en **MCP Apps (`ui://`)** sans état métier local, avec `allowedDomains` CSP minimal et `hasTextFallback: true`.
3. Supprimer progressivement les anciennes pages CRUD dupliquées et les caches frontend stateful (Redux/React Query métier redondant) au fur et à mesure que les clients IA / A2UI prennent le relais.

---

## 3. Correspondance Anti-Patterns Legacy → Forme Normale

| Anti-pattern fréquent dans le legacy | Cible dans `crux` | Comment migrer sans risque |
|---|---|---|
| Route Next.js de 400 lignes mêlant Stripe + Supabase + PostHog | Coquille HTTP 15 lignes → `syncs/` pur + `adapters/` | Extraire d'abord les types + `fake.ts`, prouver par DST, puis brancher la coquille |
| `console.log("stripe evt", req.body)` plein d'emails dans `surface/` ou `adapter.ts` | Supprimé → `platform/telemetry.ts` automatique | Taguer `FIELD_CLASSIFICATIONS` dans `contract.ts` puis activer `ARCH-002` (bloque `console.*` partout hors `platform/telemetry.ts`) |
| `process.env.STRIPE_KEY` lu dans 12 fichiers | `platform/secrets.ts` unique | Remplacer fichier par fichier, puis activer `ARCH-001` en erreur bloquante |
| `SUPABASE_SERVICE_ROLE_KEY` dans une route `surface/http/reconciler-status.ts` | Banni hors `platform/secrets.ts` et `workers/reconciler*` | Activer `ARCH-006` (liste blanche de chemins explicite, aucun bypass par sous-chaîne) |
| `if (session.user.role === 'admin')` dupliqué partout | `domain/policies.ts` + tests `tenant_isolation` | Router toutes les vérifs sur `evaluatePolicy()` puis croiser avec RLS |
| `stripe.refund()` sans gestion de timeout | `CallOutcome` + `PendingObligation` + Reconciler | Wrapper le SDK dans `adapter.ts` pour renvoyer `ambiguous_timeout` explicitement |
| Script Excel qui lit/écrit S3/DB au milieu des formules | `domain/excelEngine.ts` (pur) + `syncs/excel.sync.ts` | Séparer I/O et calcul ; figer les résultats existants en Golden Datasets avant refacto |

---

## 4. Libérer la CI & Basculer le Workflow

Adopter `crux` doit **alléger et accélérer la CI** — jamais empiler des portes lentes sur d'anciens tests fragiles. Une fois un flux migré dans `src/crux/` et prouvé (`ARCH-000..011` + Chaos DST 100 % + `4/4` adversarial), appliquez cette matrice dans `.github/workflows/` :

| Job de la CI legacy | Décision | Remplacement dans la CI `crux` |
|---|---|---|
| Typecheck / build (`tsc`, `cargo check`, `mypy`) | **GARDER** | Filet compilateur rapide |
| Scan de secrets (`gitleaks` / GitHub Secret Scanning) | **GARDER** | Défense en profondeur avec `ARCH-001` & `ARCH-006` |
| Tests unitaires lourds en mocks qui reflètent l'implémentation interne | **SUPPRIMER** *(flux par flux)* | Remplacés par **~50 ms de Chaos DST (`crux verify`)** sur les vrais `syncs/` + `policies` |
| Seuil arbitraire de `% line coverage` (ex. 85 %) | **SUPPRIMER** | Remplacé par **100 % Law Survival + 4/4 Adversarial Coverage** (impossible à *reward-hacker*) |
| Suite E2E navigateur lente et instable bloquante à chaque PR | **DÉPLACER en nightly / post-merge** | Remplacée en PR par **`ARCH-008` (CSP + text fallback)** + snapshots déterministes |
| Validation humaine obligatoire sur tout refactor interne | **LIBÉRER (AUTO-MERGE)** | Auto-merge automatique si `crux pr-check --type REFACTOR` **et** `crux diff --git-base origin/main --require-empty` prouvent `Behavioral Diff == ∅` (utiliser `CODEOWNERS` uniquement sur `laws/`, `platform/`, `policies.*`, `contract.*`) |
| Relecture de diffs Git de 1 000 lignes sur `[IMPL]` / `[LAW]` | **REMPLACER** | Publier **`crux-board.html`** (topologie SVG + Security Matrix PR Diff + lois `ARCH-009`) en artefact de PR |

> Le workflow GitHub Actions de **24 lignes sans aucun script bash** (un seul appel `npx crux ci --src-dir src/crux --exclude legacy/ --app dist/src/crux/app.js --auto-merge-refactor` qui enchaîne garde-fous, contrat PR, Chaos DST, diff inter-commits, `crux-board.html`, résumé GitHub Actions et auto-merge `[REFACTOR]`) ainsi que les règles de coexistence `@vaubaan/harness` figurent dans **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)**.

---

## 5. Prompts Prêts à l'Emploi pour Agents de Migration

### Prompt 0 — Migration autonome guidée (point d'entrée recommandé)
> Lis `skills/migrate-to-crux/SKILL.md` dans `@vaubaan/crux`. Audite ce dépôt, migre notre flux le plus risqué via *Strangler Fig* dans `src/crux/` (PR `[LAW]` + shadow audit, puis PR `[IMPL]` prouvée 100 % Chaos DST), mets à jour notre workflow (`AGENTS.md` / `WORKFLOW.md` / template PR en respectant `@vaubaan/harness` s'il est présent) et libère notre CI avec `.github/workflows/crux-gates.yml` (auto-merge `[REFACTOR]` sur `Behavioral Diff == ∅` + artefact `crux-board.html`).

### Prompt A — Extraction d'un contrat, d'une loi & d'un Shadow Audit (PR `[LAW]`)
> Analyse `app/api/webhooks/stripe/route.ts` et les tables Supabase liées. Ne modifie aucun fichier legacy. Propose uniquement une PR `[LAW]` contenant :
> 1. `src/crux/clouds/stripe/contract.ts` avec l'état abstrait minimal et `FIELD_CLASSIFICATIONS` complet (`public | internal | pii | secret`),
> 2. `src/crux/laws/billing.laws.ts` avec les invariants de sûreté, sécurité multi-tenant et vivacité,
> 3. `tests/shadow-audit-stripe.test.ts` prouvant que la nouvelle loi détecte un bug existant dans le handler legacy.
> Liste ensuite 3 cas de panne réels non gérés par le code actuel.

### Prompt B — Implémentation pure + preuve DST (PR `[IMPL]`)
> Implémente `src/crux/syncs/billing.sync.ts`, `src/crux/clouds/stripe/fake.ts` et le harness DST `src/crux/harness.ts` (incluant le *Minimum Adversarial Action Set*) pour satisfaire toutes les lois de `src/crux/laws/billing.laws.ts`. Interdiction stricte de modifier `laws/`, `platform/`, `domain/policies.ts` ou `contract.ts`. Lance `crux lint . --src-dir src/crux` et `crux verify . --harness ./dist/src/crux/harness.js --seeds 200` jusqu'à obtenir 0 erreur AST et 100 % de Chaos Survival.

### Prompt C — Refactoring sans changement de comportement (PR `[REFACTOR]`)
> Simplifie `src/crux/syncs/billing.sync.ts` et `src/crux/clouds/stripe/adapter.ts` sans changer le comportement observable et sans toucher `tests/**` ni `harness.ts`. Vérifie via `crux pr-check --type REFACTOR --src-dir src/crux` et `crux diff . --harness ./dist/src/crux/harness.js --require-empty` que `Behavioral Diff == ∅`.
