# WORKFLOW.md — Constitution Opérationnelle du Cycle de Vie Post-IA (`@vaubaan/crux`)

> **Review the crux. Prove the rest.**
> Ce document régit l'ensemble du cycle de vie logiciel d'un projet structuré en **Forme Normale `@vaubaan/crux`** (`platform/`, `clouds/`, `syncs/`, `domain/`, `laws/`, `surface/`), en **TypeScript**, **Python**, **Rust** ou **monorepo polyglotte** (voir le squelette de référence `ticket-box` dans `examples/ts/`, `examples/python/` et `examples/rust/`). Il s'applique de manière identique aux **humains** et aux **agents IA**.

> [!NOTE]
> **Coexistence avec `@vaubaan/harness@3.0.1`** : dans un dépôt gouverné par `@vaubaan/harness`, ne jamais éditer manuellement le fichier `AGENTS.md` checksummed par `.harness-manifest.json`. Consigner les règles `crux` dans `docs/skills/*.skill.md`, `docs/quality/code-quality.md` et `docs/workflow/coding-workflow.md`.

---

## Vue d'ensemble — 5 Contrats de PR, Behavioral Diff & Cycle en 7 Étapes

```mermaid
flowchart LR
    subgraph CONTRATS["5 Contrats de PR (Gate 1b: crux pr-check)"]
        direction TB
        C1["[LAW] (laws/, contract.*, shadow-audit*)"]
        C2["[PLATFORM] (platform/, domain/policies.*)"]
        C3["[IMPL] (syncs/, domain/, adapter/fake)"]
        C4["[REFACTOR] (interne seul, tests & harness VERROUILLES)"]
        C5["[WIDGET] (surface/widgets/, surface/web/)"]
    end

    subgraph CI["Etapes 2-3 : CI Niveau 0 (< 2 min, zero secret)"]
        direction TB
        G1["Gates 1a-1b : crux lint (ARCH-000..011) + crux pr-check"]
        G2["Gate 2 : Chaos DST (100% Survival + AdversarialPack 4/4)"]
        G3["Gate 3 : Behavioral Diff (--git-base main) + crux elicit"]
        G4["Gate 4 : MCP Schema + Snapshots + CSP allowedDomains"]
        G1 --> G2 --> G3 --> G4
    end

    subgraph REVIEW["Etape 4 : Double Review & Verdict"]
        direction TB
        RH["Review Humaine Obligatoire ([LAW] / [PLATFORM])"]
        RC["Triade IA + Cockpit crux board 5 min ([IMPL] / [WIDGET])"]
        AM["Auto-Merge Zero Review ([REFACTOR] si Behavioral Diff == Vide)"]
        BLK["BLOCAGE : Behavioral Diff != Vide ou Violation Contrat"]
    end

    subgraph PROD["Etapes 5-7 : Sandbox, Prod & Boucle d'Incident"]
        direction TB
        S5["Etape 5 (Gate 5) : Merge Queue (RLS >= Policies + Shadow Replay)"]
        S6["Etape 6 (Gate 6) : CD Expand-and-Contract + Check pending v1"]
        S7["Etape 7 : Reconciler 15 min + Shadow Harvest + Trace d'Incident"]
        S5 --> S6 --> S7
    end

    C1 --> G1
    C2 --> G1
    C3 --> G1
    C4 --> G1
    C5 --> G1

    G4 -->|"[LAW] / [PLATFORM]"| RH
    G4 -->|"[IMPL] / [WIDGET]"| RC
    G4 -->|"[REFACTOR] & Diff == Vide"| AM
    G3 -->|"[REFACTOR] & Diff != Vide"| BLK

    RH --> S5
    RC --> S5
    AM --> S5
    S7 -.->|"Trace anonymisee -> Repro DST -> Nouvelle PR [LAW]"| C1
```

---

## 1. Les 5 Acteurs et la Matrice de Responsabilités (RACI)

La qualité post-IA repose sur une **séparation stricte des pouvoirs** : l'agent qui écrit l'implémentation ne valide **jamais** les lois, ne révise **jamais** sa propre PR et n'a **jamais** accès aux secrets de production.

| Acteur | Nature | Périmètre d'écriture exclusif | Pouvoir de blocage / Décision |
|---|---|---|---|
| **Architecte / Produit** | Humain | `src/laws/**`, `src/platform/**`, `src/domain/policies.{ts,py,rs}`, `src/clouds/*/contract.{ts,py,rs}` | Seul habilité à approuver `[LAW]` / `[PLATFORM]`, trancher les scénarios élicités et élargir une CSP widget. |
| **Agent Auteur** | IA | `src/syncs/**`, `src/domain/**` (hors `policies.*`), `src/clouds/*/adapter.*`, `fake.*`, `src/surface/**` | Ouvre des PR `[IMPL]` ou `[WIDGET]`. **Interdit** de modifier `laws/`, `platform/`, `policies.*` ou `contract.*`. |
| **Agent Adversaire (*Spec Red-Teamer*)** | IA (indépendant) | Commentaires de PR & propositions de scénarios | Génère 2–3 scénarios ambigus non couverts pour le Cockpit Humain ; peut bloquer si un cas critique est non tranché. |
| **Agent Sécurité & FinOps** | IA (indépendant) | Commentaires de PR & alertes sécurité | Audite RLS, `service_role`, signatures webhook raw-body, CSP `allowedDomains`, tags PII/RGPD et risques de coûts cloud. |
| **Agent Jardinier (*Gardener*)** | IA (planifié) | PR `[REFACTOR]` sur code interne (jamais `tests/**` ni `harness.*`) | Maintient l'entropie à zéro ; **auto-mergeable** uniquement si `Behavioral Diff == ∅` et toutes les portes vertes. |

---

## 2. Git Flow : Trunk-Based à 5 Contrats de PR

* **Branche unique permanente** : `main` (protégée, Merge Queue obligatoire, aucun push direct).
* **Branches éphémères courtes** : 1 tâche atomique = 1 branche isolée (durée de vie < 24h), nommée `<type>/<slug>` (ex. `law/gdpr-cascade`, `impl/video-delete-preparing`, `refactor/stream-excel`).
* **Convention de titre obligatoire** (parsée par Gate 1b `crux pr-check`, compatible monorepo `services/<svc>/src/...` et brownfield `src/crux/...`) :

| Préfixe PR | Fichiers autorisés | Exigence CI spécifique | Review Humaine | Auto-Merge |
|---|---|---|---|---|
| **`[LAW]`** | `src/laws/**`, `src/clouds/*/contract.{ts,py,rs}`, `tests/shadow-audit*.test.*` / `tests/shadow_audit*`, `WORKFLOW.md` / `docs/**` | Nouveaux invariants valides + tags PII présents (+ preuve optionnelle de bug legacy) | **Obligatoire** | Jamais |
| **`[PLATFORM]`** | `src/platform/**`, `src/domain/policies.{ts,py,rs}`, `docs/**` / harness config | Audit AST + Agent Sécurité obligatoire | **Obligatoire** | Jamais |
| **`[IMPL]`** | `src/syncs/**`, `src/domain/**` (hors `policies.*`), `clouds/*/adapter.*`, `fake.*`, `surface/tools/**`, `tests/**`, `src/harness.*` | Gates 1→5 verts ; **blocage anti-reward-hacking** sur fichiers protégés | **Cockpit 5 min** (Behavioral Diff + scénarios) | Non |
| **`[REFACTOR]`** | Code interne uniquement (`syncs/`, `domain/` hors `policies.*`, `adapter.*`) — **`tests/**` et `src/harness.{ts,py,rs}` strictement interdits** | **Preuve `Behavioral Diff == ∅`** + Gates 1→5 verts + verrou anti-reward-hacking sur tests/harness | **Zéro** | **Oui** (après Review IA) |
| **`[WIDGET]`** | `src/surface/widgets/**`, `src/surface/design/**`, `src/surface/web/**` | Typage MCP + Snapshots multi-états + CSP inchangée | **Visuelle** (captures + CSP si modifiée) | Non |

---

## 3. Le Cycle de Vie Complet en 7 Étapes

### Étape 1 — Spécification par Loi & Contrat (`PR [LAW]` ou `[PLATFORM]`)
1. L'humain (aidé par l'IA en mode discussion) formule le changement fonctionnel ou de sécurité **uniquement** sous forme :
   * d'évolution de contrat dans `clouds/*/contract.ts` (avec tags `public | internal | pii | secret` et `CallOutcome` explicite),
   * d'évolution de permissions dans `domain/policies.ts` (règles default-deny),
   * d'invariants de sûreté / sécurité / RGPD / vivacité dans `laws/` (et, en brownfield, un test `tests/shadow-audit*.test.*` prouvant la reproduction du bug legacy).
2. La PR `[LAW]` est courte (20–80 lignes), relue et mergée sur `main` par l'humain **avant** l'implémentation.
   *Exception pragmatique* : en phase d'exploration rapide, un humain peut ouvrir un *stacked pair* (`PR #1 [LAW]` → `PR #2 [IMPL]` basée dessus), mais la fusion reste strictement ordonnée.

### Étape 2 — Implémentation Autonome en Niveau 0 (`PR [IMPL]`)
1. L'Agent Auteur crée sa branche depuis `main` dans un environnement **Niveau 0 (zéro secret, zéro réseau, 100 % `fakes/`)**.
2. Il implémente `syncs/`, `domain/`, `clouds/*/adapter.ts` et/ou `surface/tools/` (et maintient le *Minimum Adversarial Action Set* via `AdversarialPack` + `auditAdversarialCoverage` 4/4 dans `src/harness.{ts,py,rs}`).
3. Avant d'ouvrir la PR, il boucle localement sur :
   ```bash
   npm run build
   npx crux lint .
   npx crux verify . --app ./dist/src/app.js --seeds 200
   npx crux diff . --git-base main --app ./dist/src/app.js --require-empty
   npx crux board . --app ./dist/src/app.js --git-base main --out crux-board.html
   ```
4. S'il estime qu'une loi dans `laws/` est contradictoire ou incomplète, il **ne la modifie pas** : il ouvre un commentaire structuré demandant une PR `[LAW]` à l'humain.

### Étape 3 — Vérification Automatique en CI (Portes 1 à 4)
À chaque push sur la PR, la CI exécute les 4 portes rapides (< 2 minutes, sans secrets prod) :
* **Porte 1a (`crux lint`)** : fail-closed `ARCH-000` (échec si 0 fichier analysé), pureté AST, interdiction `process.env` (`ARCH-001`), interdiction globale `console.*`/`print()`/`println!` hors `platform/telemetry.*` (`ARCH-002` — inclut `surface/` et `adapter.*`), interdiction `Date.now`/`fetch` (`ARCH-003`/`ARCH-004`), DAG d'imports (`ARCH-005`), isolation stricte `SERVICE_ROLE` (`ARCH-006` : `platform/secrets.*`, `workers/reconciler*`, `workers/system-*` uniquement), tags PII (`ARCH-007`), manifest CSP (`ARCH-008`), **Human Surface Readability Gate** dans `src/laws/` (`ARCH-009` : ≤ 20 lignes non vides/fonction, imbrication de contrôle ≤ 2 hors `else if`/`elif`, interdiction des regex magiques et de `JSON.stringify`), **Container Boundary Gate** (`ARCH-010` : `src/surface/**` interdit d'importer directement `syncs/*` ou `clouds/*/adapter`, routage obligatoire par `app.dispatch(...)` dans `src/app.{ts,py,rs}`), et **Thin Composition Root Gate** (`ARCH-011` : `src/app.{ts,py,rs}` doit rester un manifeste de câblage pur — ≤ 120 lignes de code non vides hors commentaires, zéro boucle impérative `for`/`while`/`do`/`loop`, zéro regex inline et zéro appel direct I/O/HTTP/SDK).
* **Porte 1b (`crux pr-check`)** : vérification du contrat de PR et blocage anti-reward-hacking (inclut le verrouillage de `tests/**` et `src/harness.{ts,py,rs}` sur `[REFACTOR]`).
* **Porte 2 (`crux verify --app` + `auditAdversarialCoverage`)** : exécution du **vrai code** `syncs/` + `domain/policies.ts` via le Composition Root `createCruxApp` dans le simulateur DST sous injection de pannes (duplicats, désordre, `ambiguous_timeout`, crashs, déconnexions matérielles) et `AdversarialPack` (cross-tenant, viewer read-only, agents sans token/blanc/mauvais scope, webhooks non vérifiés/spoofés). Exigence : **Chaos Survival Score = 100 %** et couverture adversariale `4/4`.
* **Porte 3 (`crux diff --git-base main --app` + `crux elicit` + `crux board --git-base main`)** : empreinte canonique auto-dérivée (`canonicalFingerprint` / `canonical_fingerprint` / `canonical_debug_fingerprint`, zéro champ oublié) + calcul inter-commits du **Behavioral Diff** et du **Security Matrix PR Diff** contre `main` via `git archive` isolé (bloquant si `[REFACTOR]` avec `--require-empty` et diff non vide) + génération du **Crux Review Board HTML autonome** + élicitation agnostique au domaine de 2 à 3 micro-scénarios ambigus non classifiés.
* **Porte 4 (Surface & Widgets)** : alignement `ToolOutputSchema ↔ WidgetProps`, vérification du fallback texte, rendu des snapshots sur les 5 états canoniques (`idle`, `pending`, `settled`, `rejected`, `ambiguous_timeout`) et diff strict de `allowedDomains` (CSP).

### Étape 4 — Double Review : 3 Agents IA puis Cockpit Humain (`crux board`, 5 minutes)
1. **Les 3 Agents de Review IA** tournent dès que Portes 1–4 sont vertes et déposent un rapport synthétique unique sur la PR :
   * *Spec Red-Teamer* : 2–3 scénarios limites à classifier (`Autorisé / Interdit`).
   * *Sécurité & FinOps* : check RLS, signatures raw-body, versions API pinnées, PII, CSP, risques de coût.
   * *Entropie* : score de propreté et recommandations de `[REFACTOR]` ultérieur.
2. **Le Cockpit Humain (`crux board --git-base main`, seules 4 choses à regarder)** :
   * **Écran 1** : Topologie SVG + `FIELD_CLASSIFICATIONS` + Diff de `laws/`, `platform/`, `policies.ts`, `contract.ts` (pour `[LAW]`/`[PLATFORM]`).
   * **Écran 2** : **Security Matrix PR Diff** (`🛡️ FORBID (← PERMIT)` / `⚠️ PERMIT (← FORBID)`) + **Behavioral Diff** (transitions ajoutées / supprimées / modifiées par rapport à `main`).
   * **Écran 3** : **Scénarios élicités** → l'humain clique *Autorisé / Interdit* (chaque réponse s'ajoute comme scénario permanent dans `laws/`).
   * **Écran 4** : Alertes rouges de l'Agent Sécurité/FinOps ou captures visuelles multi-états (pour `[WIDGET]`).
   * *Règle d'or* : l'humain ne perd plus de temps à relire les 800 lignes de glue SDK si Gates 1–4 + Review IA sont verts.

### Étape 5 — Merge Queue & Porte 5 (Vrais Clouds Sandbox — Niveau 1)
Avant fusion effective dans `main`, la Merge Queue lance la **Porte 5** sur environnement éphémère (secrets sandbox via OIDC) :
* **Supabase Branching** : migrations Postgres réelles + tests automatisés prouvant que **RLS Postgres ≥ `domain/policies.ts`**.
* **Shadow Replay & Cloud Fidelity** : rejeu d'un corpus de vrais webhooks anonymisés (Stripe, Video Host) contre `adapter.ts` **et** `fake.ts` (vérifie que `Cloud Fidelity Score == 100 %`).
* **Contract Metadata Check** : vérifie que tout appel async propage `{ traceId, env, idempotencyKey }` dans ses `metadata` partenaires.
* **Corpus Domaine** : Property-Based Testing + Golden Datasets (vrais fichiers Excel pièges) contre le worker conteneurisé.

### Étape 6 — Déploiement Continu (Porte 6 — Niveau 3 Prod)
1. **Base de données (Expand-and-Contract obligatoire)** :
   * PR 1 : ajout de colonne/table nullable ou backfill idempotent (compatible `v1` et `v2`).
   * PR 2 : bascule du code applicatif.
   * PR 3 : nettoyage de l'ancien schéma uniquement une fois le trafic drainé.
2. **Workflows & obligations `pending` en vol** :
   * Chaque `PendingObligation` porte un champ `version` (`v1`, `v2`...).
   * On ne supprime jamais le gestionnaire d'une version `v1` tant que `SELECT count(*) FROM pending_obligations WHERE version = 'v1' AND status = 'pending'` est > 0 (drain naturel ou migration explicite).
3. **Déploiement progressif** : Vercel Preview → Canary/Prod + workers, avec injection OIDC stricte des secrets (zéro clé prod en local).

### Étape 7 — Production Vivante, Drift Control & Boucle d'Incident
En production, 3 jobs planifiés ferment définitivement la boucle :
1. **Reconciler-as-Code (toutes les 15 min)** : relit l'état réel de Supabase, Stripe et Video Host et évalue les **mêmes prédicats** que `src/laws/`. Répare idempotemment les dérives connues et alerte dès que `Live Reconciliation Drift Rate > 0`.
2. **Capture Shadow Replay (quotidien)** : échantillonne et anonymise via `platform/telemetry.ts` de vrais payloads/webhooks de prod et les injecte dans le jeu de test de la Porte 5 (détecte immédiatement tout *Fake ↔ Real Cloud Drift*).
3. **Trace Mining & FinOps (hebdomadaire)** : compare les transitions réellement observées en prod au graphe de `syncs/` (repère le code mort) et audite le coût par flux + l'âge p99 des obligations `pending`.

#### Protocole d'Incident de Production (*Prod Trace → Instant DST Repro*)
Lorsqu'un incident survient en production :
1. **Stopper l'hémorragie** (circuit-breaker, rollback ou réparation idempotente par le reconciler).
2. **Exporter la trace anonymisée** du `traceId` fautif depuis `platform/telemetry.ts`.
3. **Rejouer en local dans le DST** : transformer cette trace en scénario déterministe qui **échoue** sur `main`.
4. **Corriger définitivement la classe de bugs** :
   * Si un invariant manquait ou si le Fake ne modélisait pas un comportement réel du partenaire → `PR [LAW]` (ajout loi/scénario) + mise à jour `fake.ts`.
   * Puis `PR [IMPL]` qui passe 100 % du DST + la nouvelle trace de prod.
   * Résultat : **ce bug ne peut mathématiquement plus jamais réapparaître**.

---

## 4. Catalogue Complet des Jobs CI/CD & Production

| Job | Déclencheur | Commande / Action | Env | SLA | Bloquant |
|---|---|---|---|---|---|
| `gate-1a-ast-lint` | Chaque push PR | `crux lint . [--src-dir src/crux]` | Niveau 0 | < 5 s | Oui (fail-closed) |
| `gate-1b-pr-contract` | Chaque push PR | `crux pr-check --type ...` | Niveau 0 | < 2 s | Oui |
| `gate-2-chaos-dst` | Chaque push PR | `crux verify . --harness ./dist/src/harness.js --seeds 200` | Niveau 0 | 15–45 s | Oui |
| `gate-3-behavioral-diff` | Chaque push PR | `crux diff --git-base main --harness ./dist/src/harness.js --require-empty` + `crux elicit .` | Niveau 0 | 15–30 s | Oui (`[REFACTOR]`) |
| `gate-4-surface-widgets` | PR touchant `surface/` | Typecheck MCP + Snapshots + Diff CSP | Niveau 0 | ~30 s | Oui |
| `ai-review-triad` | Après Gates 1–4 verts | 3 agents indépendants (Adversaire, Sécu/FinOps, Entropie) | Niveau 0 | ~45 s | Alertes rouges |
| `gate-5-real-cloud-contracts` | Merge Queue | Supabase Branch + RLS ≥ Policies + Shadow Replay + Excel Corpus | Niveau 1 | 1–3 min | Oui |
| `gate-6-cd-deploy` | Merge sur `main` | Expand-and-Contract DB + Vercel/Workers + check `pending v1` | Niveau 3 | 2–4 min | Oui |
| `prod-reconciler-cron` | Cron 15 min | Évalue `laws/` sur snapshots prod + réparation idempotente | Niveau 3 | < 30 s | Alerte P1 |
| `prod-shadow-harvest` | Cron quotidien | Anonymise vrais webhooks prod → ouvre PR mise à jour corpus Gate 5 | Niveau 2 | < 2 min | Alerte Drift |
| `weekly-gardener-refactor` | Cron hebdo | Agent Jardinier ouvre PR `[REFACTOR]` prouvées `Behavioral Diff == ∅` | Niveau 0→1 | Async | Auto-merge |
| `metrics-dashboard` | Quotidien / chaque release | `crux metrics` → publie les 6 métriques de qualité Post-IA | Niveau 0+3 | < 15 s | Suivi SLO |

---

## 5. Règles d'Exception & Gouvernance des Dérogations

* **Aucune exception silencieuse** : toute désactivation ponctuelle d'une règle AST ou d'une porte CI exige un tag explicite `// crux-waiver(ticket-id, expires: YYYY-MM-DD)` dans une PR `[PLATFORM]` validée par un humain, et incrémente immédiatement la métrique **#6 Boundary Purity** (cible : `0`).
* **Expiration automatique** : un waiver expiré fait échouer Gate 1a automatiquement.
