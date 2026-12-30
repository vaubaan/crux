# AGENTS.md — Règles Impératives Polyglottes (`@vaubaan/crux` v3.0 — TS / Python / Rust)

> **Review the crux. Prove the rest.**

Lis `WORKFLOW.md` avant toute tâche. Ce contrat s'applique de manière identique en **TypeScript**, **Python 3.10+** et **Rust 2021** (y compris en monorepo polyglotte, en migration brownfield `src/crux/`, et dans le squelette canonique `ticket-box` sous `examples/ts/`, `examples/python/` et `examples/rust/`) :

> **Coexistence `@vaubaan/harness@3.0.1`** : si votre dépôt est gouverné par `@vaubaan/harness`, ne **jamais** éditer manuellement le fichier `AGENTS.md` protégé par checksum ; placez ces règles `crux` dans `docs/skills/*.skill.md`, `docs/quality/code-quality.md` et `docs/workflow/coding-workflow.md`.

1. **Topologie canonique (6 dossiers + Composition Root)** : `platform/`, `clouds/`, `syncs/`, `domain/`, `laws/`, `surface/`, assemblés dans `src/app.{ts,py,rs}` via `createCruxApp` (`@vaubaan/crux/runtime`, `crux_py`, `crux_rs`).
2. **Règles statiques bloquantes (`crux lint <dir> [--lang auto|ts|python|rust] [--src-dir <dir>] [--exclude <pat>]`, `ARCH-000..011`)** :
   - `ARCH-000` : **Fail-closed** — si `0` fichier source correspond sous `--src-dir`, la CI échoue (`exit 1`) ; aucun faux-vert silencieux.
   - `ARCH-001` : Accès env brut interdit hors `platform/secrets.{ts,py,rs}` (`process.env`, `os.environ`/`os.getenv`, `std::env::var`).
   - `ARCH-002` : Sorties/logs impératifs bruts interdits dans **toutes les zones sous `src/`** hors `platform/telemetry.{ts,py,rs}` et fichiers de tests (`console.*`, `print`/`logging.*`, `println!`/`eprintln!`/`dbg!`/`log::`/`tracing::`) — couvre aussi `src/surface/**` et `src/clouds/*/adapter.*`.
   - `ARCH-003` : Horloge & aléa non déterministes interdits dans `syncs/` et `domain/` (`Date.now`/`Math.random`, `time.time`/`datetime.now`/`random.*`/`uuid4`, `SystemTime::now`/`rand::`/`Uuid::new_v4`).
   - `ARCH-004` : I/O réseau/disque et SDK partenaires interdits dans `syncs/` et `domain/` (`fetch`/`stripe`, `requests`/`httpx`/`open()`, `std::fs`/`reqwest`/`sqlx`).
   - `ARCH-005` : Respect strict du DAG d'imports (`syncs/` et `domain/` n'importent jamais `adapter`, `fake`, `platform/secrets` ni `surface/` ; les widgets n'importent jamais `laws/`, `syncs/`, `adapter` ni `platform/secrets`).
   - `ARCH-006` : `SERVICE_ROLE` / `serviceRoleKey` / `service_role_key` interdit hors chemins privilégiés explicites (`platform/secrets.*`, `workers/reconciler*`, `workers/system-*`). Les chaînes littérales défensives dans `laws/` (listes de détection de fuite) sont autorisées.
   - `ARCH-007` : Chaque `clouds/*/contract.{ts,py,rs}` doit exposer `FIELD_CLASSIFICATIONS` (`public | internal | pii | secret`).
   - `ARCH-008` : Chaque widget MCP App (`*.widget.ts`, `*_widget.ts`, `*_widget.py`, `*_widget.rs`) doit déclarer sa CSP minimale (`allowedDomains`/`allowed_domains`) et `hasTextFallback`/`has_text_fallback = true`.
   - `ARCH-009` : **Human Surface Readability Gate (`laws/**` uniquement)** — chaque fonction/callback dans `laws/` doit faire `≤ 20` lignes non vides, profondeur d'imbrication de contrôle `≤ 2` (`else if`/`elif` n'incrémente pas), aucune regex magique (`/.../`, `new RegExp`, `import re`/`re.compile`/`re.search`/`re.match`, `Regex::new`), et aucun `JSON.stringify` (TS). Décomposer en petits prédicats nommés lisibles en langage clair.
   - `ARCH-010` : **Container Boundary Gate (`surface/**`)** — interdit à `src/surface/**` d'importer directement `syncs/*` ou `clouds/*/adapter`. Toute commande/mutation passe par `app.dispatch(...)` dans `src/app.{ts,py,rs}` afin que le Policy Gate, l'isolation des secrets et la rédaction PII soient impossibles à contourner.
   - `ARCH-011` : **Thin Composition Root Gate (`src/app.{ts,py,rs}`)** — le Composition Root doit rester un manifeste de câblage déclaratif pur : `≤ 120` lignes de code non vides hors commentaires/docstring, aucune boucle impérative (`for`/`while`/`do`/`loop`), aucune regex inline (`/.../`, `new RegExp`, `import re`/`re.*`, `use regex::`/`Regex::new`), et aucun appel direct I/O/HTTP/SDK (`fetch`, `node:fs`, `requests`, `open()`, `std::fs`, `reqwest::`, etc.). Déplacer les specs de sync dans `src/syncs/` et les fakes/simulations dans `src/harness.{ts,py,rs}` (via `defineSimulation` en TS).
3. **Anti-Reward-Hacking (`crux pr-check`)** :
   - Dans une PR `[IMPL]` ou `[REFACTOR]`, ne **jamais** modifier `laws/**`, `platform/**`, `domain/policies.{ts,py,rs}` ou `clouds/*/contract.{ts,py,rs}` (y compris sous `src/crux/...` ou un sous-service de monorepo `services/*/src/...`).
   - Dans une PR `[REFACTOR]` (auto-mergeable), ne **jamais** modifier `tests/**` ni `src/harness.{ts,py,rs}` (`ANTI-REWARD-HACKING BLOCK`).
   - Dans une PR `[LAW]`, les tests d'audit fantôme `tests/shadow-audit*.test.*` / `tests/shadow_audit*` sont autorisés pour prouver qu'une nouvelle loi reproduit un bug legacy.
4. **Validation locale obligatoire** : `npm test` (exécute TS + Python + Rust), `npm run lint:arch` (`ARCH-000..011` sur `examples/ts`, `examples/python`, `examples/rust`), `npm run verify`, `npm run board:demo`.
5. **Migration d'un projet existant (Brownfield)** : si tu es invoqué dans un dépôt legacy pour adopter `@vaubaan/crux`, lis et applique **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** (migration *Strangler Fig* dans `src/crux/`, adaptation du workflow / `@vaubaan/harness` et libération de la CI).
