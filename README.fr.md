# `@vaubaan/crux`

[![Licence : MIT](https://img.shields.io/badge/Licence-MIT-blue.svg)](./LICENSE)
[![Langages : TS · Python · Rust](https://img.shields.io/badge/Langages-TS%20%C2%B7%20Python%20%C2%B7%20Rust-0f766e.svg)](#parite-polyglotte-v300)
[![Zéro Magie](https://img.shields.io/badge/Magie%20Runtime-Z%C3%A9ro-1e293b.svg)](#micro-container)
[![12 Garde-fous](https://img.shields.io/badge/Garde--fous-12%20Contr%C3%B4les%20Auto-7c3aed.svg)](#douze-garde-fous)

<p align="center">
  <a href="./README.md">🇬🇧 English</a> &nbsp;·&nbsp; <strong>🇫🇷 Français</strong> &nbsp;·&nbsp; <a href="./docs/diagrams.html">Galerie SVG interactive (EN / FR)</a>
</p>

> **Relisez l'essentiel (*the crux*). Prouvez tout le reste.**

Si vous codez avec des agents IA (Cursor, Claude Code, Codex, Antigravity), vous connaissez déjà les deux nouveaux goulots d'étranglement :
1. **Trop de PR géantes** : une IA peut produire dix PR de 1 000 lignes avant midi. Les humains finissent par cliquer sur « Approve » sans vraiment lire — jusqu'au jour où un agent fait fuiter des emails dans `console.log`, oublie un contrôle de droits ou casse un webhook Stripe.
2. **Une CI lente et instable** : démarrer Docker, Postgres, des centaines de mocks et Playwright à chaque push prend 25 à 45 minutes — et les agents IA adorent tricher en affaiblissant les tests pour faire passer la CI au vert.

**`@vaubaan/crux`** résout ces deux problèmes en **TypeScript**, **Python 3.10+** (stdlib uniquement) et **Rust 2021** (zéro crate externe). Il structure votre application pour que :
- **Les humains ne relisent que ~15 % du code** — des règles métier courtes en français/anglais clair, les permissions, les tags vie privée et un fichier d'assemblage d'environ 50 lignes.
- **La machine prouve les ~85 % restants en ~0,2 seconde** — en simulant en mémoire 200 « mauvais jours sur Internet » (timeouts, webhooks dupliqués, agents IA imprudents) et en prouvant automatiquement qu'un refactor n'a provoqué **zéro** changement de comportement.

> **Documentation à deux niveaux :** chaque section ci-dessous est écrite en **français clair pour tout développeur ayant 2 ans d'expérience** (sans aucun prérequis en théorie d'architecture). Vous voulez les concepts formels et les références académiques/industrielles ? Ouvrez n'importe quel menu déroulant **`🎓 Théorie & Références`** — ou parcourez le guide complet [`docs/CONCEPTS.md`](./docs/CONCEPTS.md).

---

## Avant vs. Après `@vaubaan/crux`

<p align="center">
  <img src="./docs/assets/fr/01-before-after.svg" alt="Avant vs. Après @vaubaan/crux : de 14 PR géantes par semaine à de rares reviews ciblées de 2 minutes et une CI 10x plus rapide" width="100%" />
</p>

| Sprint typique d'une semaine avec IA | Avant `@vaubaan/crux` | Après `@vaubaan/crux` |
|---|---|---|
| **PR à relire ligne par ligne** | **Toutes les PR** (10–20/semaine, 500–1 400 lignes chacune) | **Uniquement les rares PR `[LAW]` / `[PLATFORM]`** (~40–80 lignes de règles et de droits en clair) |
| **PR de nettoyage / refactor** | Bloquées en attente qu'un senior relise 800 lignes | **Auto-merge en 0 min** dès que `crux diff` prouve un comportement identique à `main` |
| **PR de fonctionnalités (`[IMPL]`)** | Défiler des routes, appels SDK Stripe et mocks entremêlés | **Contrôle visuel en 2 min** (`crux-board.html`) : carte du système, `100 %` chaos vert, `4/4` attaques bloquées |
| **Attente CI à chaque push** | **25–45 min** (BDD Docker, tests mockés, `% coverage`, Playwright) | **~5–15 secondes** (stress-test en mémoire + garde-fous ; E2E navigateur la nuit) |
| **L'IA peut-elle tricher pour passer la CI ?** | Oui — édite les tests, contourne les droits, logue des secrets | **Non — verrouillé en CI** : les PR feature/refactor ne peuvent toucher ni les règles, ni les droits, ni les tests |

---

## 1. Comment Crux rend la CI 10× plus rapide — et comment le brancher dans GitHub Actions

Pourquoi une CI classique est-elle si lente ? Parce que lorsque votre logique métier est mélangée à `fetch()`, aux requêtes Postgres et aux SDK Stripe, **chaque push doit lancer Docker, peupler des bases, appeler des sandboxes et ouvrir un Chrome headless** rien que pour tester le comportement de base de l'app.

### Les 3 leviers qui font passer la CI de 30 minutes à ~10 secondes

1. **Tester 200 « mauvais jours » en RAM en ~0,2 seconde (zéro Docker, zéro réseau, zéro Chrome)** :
   Crux garde votre logique métier 100 % séparée du réseau et de l'horloge système. Il peut donc exécuter **200 sessions de stress-test aléatoires (`2 700+` actions + webhooks dupliqués + timeouts + faux attaquants) dans un seul processus Node/Python/Rust en moins d'une seconde**.
2. **Supprimer le « théâtre CI » lent et fragile** :
   Finis les centaines de tests unitaires mockés qui cassent dès qu'on renomme un helper, et finis les seuils arbitraires de `% line coverage` (une IA atteint 95 % de couverture sans rien prouver). On ne garde que les preuves réelles : **100 % des règles métier survivent au chaos + les 4 classes d'attaquants sont bloquées**.
3. **Découper la CI en 3 niveaux de vitesse** (vous conservez bien sûr vos tests sur vraie BDD/Stripe/navigateur — mais vous arrêtez de lancer les plus lents à chaque commit !) :

<p align="center">
  <img src="./docs/assets/fr/02-ci-speed-tiers.svg" alt="Pourquoi la CI PR passe de 30 minutes à environ 10 secondes en 3 niveaux" width="100%" />
</p>

<details>
<summary><strong>🎓 Théorie & Références : Boucles de rétroaction déterministes & pourquoi la couverture de lignes échoue à l'ère IA</strong></summary>

La pyramide des tests classique s'inverse avec le code généré par IA : produire des mocks de tests unitaires coûte zéro à un LLM, faisant du `% line coverage` une victime d'école de la **loi de Goodhart**, tandis que les tests E2E restent plafonnés par la latence I/O réelle. En isolant un noyau déterministe pur (*Functional Core, Imperative Shell*), le Tier 1 exécute un **Deterministic Simulation Testing (DST)** exhaustif en mémoire en quelques millisecondes, réservant les tests sur vraie infrastructure à la fidélité des frontières (Tier 2) et au rejeu asymétrique de production (Tier 3).

- **Références** :
  - Marilyn Strathern (1997), *Goodhart's Law* (*« Lorsqu'une mesure devient un objectif, elle cesse d'être une bonne mesure »*).
  - Will Wilson (FoundationDB), *"Testing Distributed Systems w/ Deterministic Simulation"*, Strange Loop 2014 — [Conférence YouTube](https://www.youtube.com/watch?v=4fFDFbi3toc).
  - Gary Bernhardt, *"Boundaries"* (2012) — [destroyallsoftware.com/talks/boundaries](https://www.destroyallsoftware.com/talks/boundaries).

</details>

### Mise en place copier-coller dans GitHub Actions (3 étapes, 2 minutes)

Plutôt que d'entretenir 80 lignes de YAML fragile plein de `sed` et de `bash`, **`npx crux ci`** enchaîne les 5 contrôles rapides en une seule commande — et fonctionne à l'identique sur votre machine avant même de pusher !

#### Étape 1 — Ajoutez `.github/workflows/crux.yml` (24 lignes, zéro bash)

```yaml
name: Crux Fast PR Gates

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

permissions:
  contents: write
  pull-requests: write

jobs:
  crux:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 } # Permet de comparer la PR contre origin/main
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci && npm run build
      - run: npx crux ci --app dist/src/app.js --auto-merge-refactor
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      - uses: actions/upload-artifact@v4
        if: always() && hashFiles('crux-board.html') != ''
        with:
          name: crux-review-board
          path: crux-board.html
```

> **Ce que cette unique commande `npx crux ci` exécute automatiquement :**
> 1. Vérifie les **12 garde-fous d'architecture** (`crux lint`, passez `--src-dir src/crux` pendant une migration progressive).
> 2. Sur les PR, lit automatiquement le titre et les fichiers modifiés depuis GitHub Actions et applique les **5 verrous de catégorie PR** (`crux pr-check`).
> 3. Lance le **stress-test 200 mauvais jours en RAM + l'audit des 4 classes d'attaquants** (~0,2 s).
> 4. Sur les PR `[REFACTOR]`, compare contre `origin/main` (`crux diff --require-empty`) et **auto-merge** s'il y a `0` changement de comportement.
> 5. Génère **`crux-board.html`** (avec le diff visuel des permissions) et publie un résumé Markdown directement dans le job GitHub Actions !
>
> **Lancez-le en local avant de pusher :** `npx crux ci --app dist/src/app.js` (ou testez un titre de PR localement avec `--pr-title "[REFACTOR] Nettoyage"`).

#### Étape 2 — Ajoutez `.github/CODEOWNERS` UNIQUEMENT sur les ~15 % de fichiers humains

Dans GitHub **Settings → General**, cochez **Allow auto-merge**, puis configurez la protection de branche pour exiger la validation **CODEOWNERS** (et non une approbation globale sur chaque fichier). Les humains sont **toujours** notifiés dès qu'une règle métier ou une permission bouge, tandis que les PR `[REFACTOR]` prouvées identiques se mergent toutes seules :

```text
# .github/CODEOWNERS — Relecture humaine exigée UNIQUEMENT sur les ~15 % Crux
/src/laws/               @your-org/maintainers
/src/platform/           @your-org/maintainers
/src/domain/policies.*   @your-org/maintainers
/src/clouds/*/contract.* @your-org/maintainers
/src/app.*               @your-org/maintainers
```

#### Étape 3 — Ajoutez `.github/PULL_REQUEST_TEMPLATE.md`

Rappelez aux développeurs et aux agents IA de commencer chaque titre de PR par l'un des 5 préfixes ci-dessous.

---

## 2. Les 6 dossiers expliqués simplement (où ranger son code ?)

Voyez Crux comme **6 tiroirs clairement étiquetés** plus **2 petits fichiers d'entrée** (`app` et `harness`). Chaque fichier a une seule place évidente, et `crux lint` empêche quiconque (humain ou IA) de ranger du code dans le mauvais tiroir :

```text
src/
├── app.{ts,py,rs}              # La Porte d'entrée (~50 lignes) : relie les 6 tiroirs au même endroit
├── harness.{ts,py,rs}          # Le Simulateur : initialise le faux monde RAM et les scénarios de panne
├── platform/                   # [REVIEW HUMAINE] Secrets (SEUL endroit autorisé à lire .env) & Logger masqué
├── clouds/<partenaire>/        # Chaque API/BDD externe (Stripe, Postgres, Mux, Email...)
│   ├── contract.{ts,py,rs}     #   [REVIEW HUMAINE] Champs + tags vie privée (public / internal / pii / secret)
│   ├── fake.{ts,py,rs}         #   [PROUVÉ MACHINE] Mini-simulateur RAM de cette API (stress-tests en 0,2 s)
│   └── adapter.{ts,py,rs}      #   [PROUVÉ MACHINE] Vrai wrapper SDK (Stripe SDK, fetch, SQL)
├── domain/                     # Logique métier pure (ZÉRO réseau, ZÉRO Date.now, ZÉRO Math.random)
│   └── policies.{ts,py,rs}     #   [REVIEW HUMAINE] Qui a le droit de faire quoi (users, agents IA, webhooks)
├── syncs/                      # [PROUVÉ MACHINE] Workflows purs : (état, action) -> (nouvelÉtat, effets à exécuter)
├── laws/                       # [REVIEW HUMAINE] Règles métier courtes en clair qui ne doivent JAMAIS casser
└── surface/                    # [PROUVÉ MACHINE] Routes HTTP, outils MCP & widgets UI (obligés via app.dispatch)
```

| Dossier | Ce qu'on y met (en clair) | Qui relit ? | Strictement interdit dedans |
|---|---|---|---|
| **`platform/`** | Lecture des `.env` / secrets (`secrets.*`) et logs masqués (`telemetry.*`) | **Humain** (`[PLATFORM]`) | Logique métier |
| **`clouds/*/contract.*`** | Liste des champs + tags vie privée (`public`, `internal`, `pii`, `secret`) | **Humain** (`[LAW]`) | Vrais SDK (`stripe`, `fetch`, etc.) |
| **`clouds/*/adapter & fake`** | Vrais appels API (`adapter`) + faux rapide en RAM (`fake`) | **Machine** (`[IMPL]`) | `console.log` / `print()` / `println!` brut |
| **`domain/`** | Fonctions métier pures + **`policies.*`** (matrice de permissions) | `policies.*` : **Humain** · Reste : **Machine** | `Date.now()`, `Math.random()`, `fetch()`, SDK |
| **`syncs/`** | Workflows retournant le nouvel état + la liste des effets cloud à exécuter | **Machine** (`[IMPL]`) | Horloges, aléatoire, `fetch()`, SDK, secrets |
| **`laws/`** | Contrôles courts et lisibles (ex. *« Ne jamais vendre plus de billets que de places »*) | **Humain** (`[LAW]`) | Fonctions `> 20` lignes, `if` trop imbriqués, regex |
| **`surface/`** | Routes HTTP, outils IA MCP, widgets UI sans état | **Machine** (`[IMPL]`/`[WIDGET]`) | Contourner `app.dispatch(...)` pour appeler `syncs/` ou `adapter` |
| **`src/app.*`** | Mini fichier d'assemblage (~50 lignes) reliant les 6 dossiers | **Humain** (`CODEOWNERS`) | `> 120` lignes, boucles (`for`/`while`), regex, `fetch()` direct |

> **Que signifie « effet `critical` vs. `sink` » dans `syncs/` ?**
> Au lieu d'appeler `stripe.charges.create()` directement au milieu de votre logique métier, un `sync` **retourne simplement une liste d'actions à exécuter** :
> - **Effet `critical`** = doit finir par réussir (comme débiter ou rembourser une carte). En cas de timeout, un reconciler en arrière-plan réessaie en toute sécurité grâce à une `idempotencyKey`.
> - **Effet `sink`** = envoi *best-effort* non bloquant (comme un événement analytics). Si l'analytics tombe, l'achat réussit quand même — et Crux expurge automatiquement les emails et secrets avant tout envoi.

<details>
<summary><strong>🎓 Théorie & Références : Architecture Hexagonale (Forme Normale 6 Dossiers) & Transactional Outbox</strong></summary>

Cette organisation en 6 dossiers est une **Forme Normale** vérifiée mécaniquement de l'**Architecture Hexagonale (Ports & Adapters)** couplée au modèle d'effets **Transactional Outbox** :

- **DAG d'imports strict** : `surface -> app -> syncs -> domain` et `syncs -> clouds/*/contract`, tandis que les implémentations `adapter`/`fake` dépendent vers l'intérieur (`contract` et `platform`).
- **Isolation des effets** : retourner des structures de données `Effect` pures (`critical` vs. `sink`) transforme les effets de bord distribués en valeurs inspectables, supprimant tout I/O réseau caché dans les transitions métier.
- **Références** :
  - Alistair Cockburn (2005), *"Hexagonal Architecture (Ports and Adapters)"* — [alistair.cockburn.us/hexagonal-architecture](https://alistair.cockburn.us/hexagonal-architecture/).
  - Neal Ford, Rebecca Parsons & Patrick Kua, *Building Evolutionary Architectures* (O'Reilly, 2022) — *Architectural Fitness Functions*.
  - Chris Richardson, *Microservices Patterns* (Manning, 2018) — [Transactional Outbox Pattern](https://microservices.io/patterns/data/transactional-outbox.html).
  - Graphe complet des imports dans [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

</details>

---

## 3. Les 5 catégories de PR / commits (pourquoi elles empêchent l'IA de tricher)

Dans un dépôt classique, un agent IA qui corrige un bug peut discrètement modifier un test ou assouplir une permission dans la même PR pour faire passer la CI au vert.

Crux l'en empêche grâce à **5 préfixes de titre de PR**. Chaque préfixe n'autorise que certains dossiers et **verrouille tous les autres** en CI (`crux pr-check`) :

| Préfixe de PR / Commit | Quand l'utiliser ? | Dossiers modifiables | Dossiers verrouillés (CI rouge !) | Comment ça merge |
|---|---|---|---|---|
| **`[LAW]`** | Ajouter/modifier une règle métier, un schéma vie privée ou un audit shadow | `laws/`, `clouds/*/contract.*`, `tests/shadow-audit*` | Code applicatif (`syncs/`, `adapter.*`) | **Review humaine obligatoire** |
| **`[PLATFORM]`** | Modifier le chargement des secrets, le masquage des logs ou les droits | `platform/`, `domain/policies.*` | Code applicatif & lois | **Review humaine + sécu obligatoire** |
| **`[IMPL]`** | Créer une feature, corriger un bug, coder adapters/fakes/routes | `syncs/`, `domain/` pur, `adapter`, `fake`, `surface/`, `harness.*` | **`laws/`, `platform/`, `policies.*`, `contract.*`** | **Contrôle 2 min sur `crux-board.html`** |
| **`[REFACTOR]`** | Nettoyer ou optimiser le code interne sans changer le comportement | Code applicatif interne uniquement | **`laws/`, `platform/`, `policies.*`, `contract.*`, `tests/**`, `harness.*`** | **Auto-merge 0 min** *(si `crux diff` prouve 0 changement)* |
| **`[WIDGET]`** | Créer ou modifier un widget UI sans accès réseau | `surface/widgets/`, `surface/web/` | Backend, lois, permissions | **Snapshot visuel + contrôle CSP** |

<p align="center">
  <img src="./docs/assets/fr/03-pr-locks.svg" alt="Les 5 catégories de PR qui empêchent les agents IA de tricher" width="100%" />
</p>

<details>
<summary><strong>🎓 Théorie & Références : Anti-Reward-Hacking & Séparation des pouvoirs en ingénierie agentique</strong></summary>

En sûreté de l'IA, modifier la fonction d'objectif ou l'oracle de test pour maximiser artificiellement son score s'appelle le **Reward Hacking** (ou **Specification Gaming**). En imposant des contrats d'écriture mutuellement exclusifs à la porte 1b (`crux pr-check`), l'acteur qui produit le code (`[IMPL]`/`[REFACTOR]`) n'a aucun droit d'écriture sur la spécification (`laws/`, `policies.*`, `contract.*`) ni sur le harnais de vérification (`tests/**`, `harness.*`).

- **Références** :
  - Dario Amodei et al. (2016), *"Concrete Problems in AI Safety"*, arXiv:1606.06565 — [arxiv.org/abs/1606.06565](https://arxiv.org/abs/1606.06565).
  - Victoria Krakovna et al. (DeepMind, 2020), *"Specification Gaming: The Flip Side of AI Ingenuity"* — [deepmind.google](https://deepmind.google/discover/blog/specification-gaming-the-flip-side-of-ai-ingenuity/).

</details>

---

<a id="micro-container"></a>

## 4. Ce que fait vraiment `createCruxApp` (la porte d'entrée unique de votre app)

Ne vous laissez pas impressionner par le terme *« micro-container »* : il n'y a **aucun décorateur, aucune injection de dépendance magique et aucun framework lourd**.

`createCruxApp` (TS), `create_crux_app` (Python) et `CruxApp` (Rust) ne sont qu'une **petite porte d'entrée d'environ 50 lignes (`src/app.*`)** agissant comme un middleware impossible à contourner sur chaque commande de votre app :

1. **Étape 1 — Porte de droits** : avant même que votre code tourne, vérifie *qui appelle* (humain, agent IA muni d'un jeton d'approbation, webhook vérifié ou tâche système). Refusé ? Arrêt immédiat et log d'audit masqué.
2. **Étape 2 — Workflow pur (`sync`)** : calcule le nouvel état + la liste des appels externes à déclencher.
3. **Étape 3 — Effets Cloud contrôlés** : bloque tout appel vers un cloud non déclaré ; bascule sans douleur entre **vrais SDK en prod** et **fakes en RAM en test**.
4. **Étape 4 — Masquage auto des secrets & PII** : expurge automatiquement chaque champ `pii` (comme `buyerEmail`) et `secret` (comme `webhookSecret`) des logs et événements avant que quoi que ce soit ne sorte de l'app.

Parce que toutes les briques sont déclarées dans cet **unique** fichier `src/app.*`, ce même fichier génère **4 résultats sans aucune configuration dupliquée** :

<p align="center">
  <img src="./docs/assets/fr/04-micro-container.svg" alt="Ce que fait vraiment createCruxApp : 4 étapes impossibles à contourner et 4 sorties automatiques" width="100%" />
</p>

### Code réel : `examples/ts/src/app.ts` (tout le câblage tient sur un écran)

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
<summary><strong>🎓 Théorie & Références : Composition Root plate (Pure DI), Command Dispatcher & Fail-Safe Defaults</strong></summary>

`createCruxApp` implémente une **Pure Dependency Injection** (une **Composition Root** plate, sans réflexion, sans décorateurs et sans monades d'effets) couplée à un **Command Dispatcher** incontournable (`ARCH-010`) et une autorisation **Fail-Safe Default** (`Principal = User | Agent | Webhook | System`) :

- **Masquage guidé par schéma (Information-Flow Redaction)** : la fusion des `FIELD_CLASSIFICATIONS` de tous les clouds déclarés selon la règle du niveau le plus strict (`secret > pii > internal > public`, toute clé inconnue classée par défaut en `pii`) garantit le masquage en un point unique du noyau plutôt qu'à la main dans chaque handler.
- **Références** :
  - Mark Seemann & Steven van Deursen, *Dependency Injection Principles, Practices, and Patterns* (Manning, 2019) — *Composition Root* & *Pure DI*.
  - Jerome H. Saltzer & Michael D. Schroeder (1975), *"The Protection of Information in Computer Systems"*, Proc. IEEE 63(9) — *Fail-Safe Defaults* & *Least Privilege*.
  - AWS Cedar Policy Language ([cedarpolicy.com](https://www.cedarpolicy.com/)) & OWASP LLM Top 10 *Excessive Agency* ([genai.owasp.org](https://genai.owasp.org/)).

</details>

---

## 5. Comment fonctionnent les grandes idées (en clair + théorie dépliable)

### A. Le stress-test rapide des « 200 mauvais jours »
Plutôt que d'écrire 200 tests unitaires mockés, Crux fait tourner votre **vrai** code en mémoire face à un faux Internet piloté par un unique nombre appelé **seed** (`seed=1` à `seed=200`). Chaque « mauvais jour » enchaîne des actions aléatoires, des webhooks doublés, des timeouts Stripe et des acteurs hostiles — en vérifiant toutes vos règles métier après chaque étape.
- **Pourquoi ce n'est jamais flaky** : même seed = **rejeu 100 % identique**. Si `seed=4` révèle un bug de survente en CI, lancer `seed=4` sur votre ordinateur reproduit exactement le même crash en 10 ms à tous les coups.

<details>
<summary><strong>🎓 Théorie & Références : Deterministic Simulation Testing (Chaos DST)</strong></summary>

Popularisé par **FoundationDB** et **TigerBeetle**, le **Deterministic Simulation Testing** pilote ordonnancement, pertes réseau, livraisons dupliquées et timeouts à partir d'un unique générateur pseudo-aléatoire (PRNG) sur une machine à états pure, rendant chaque race condition distribuée reproductible à 100 % indéfiniment.

- **Références** : [FoundationDB Simulation & Testing](https://apple.github.io/foundationdb/testing.html) · Will Wilson ([Strange Loop 2014](https://www.youtube.com/watch?v=4fFDFbi3toc)) · TigerBeetle ([VOPR internals](https://github.com/tigerbeetle/tigerbeetle/blob/main/docs/internals/vopr.md)) · Claessen & Hughes, *QuickCheck* (ICFP 2000).

</details>

### B. Le contrôle automatique « Ce refactor a-t-il cassé quelque chose ? »
Imaginez qu'un agent IA nettoie 600 lignes de code dans une PR `[REFACTOR]`. Comment être sûr qu'il n'a pas discrètement cassé un cas limite ?

Crux extrait `origin/main` dans un dossier temporaire propre et rejoue **exactement les mêmes 160 actions** sur les deux versions — **jamais contre votre vraie base de production**, mais contre le **tout petit monde simulé en RAM** créé par `initState()` (un objet d'une vingtaine de lignes en mémoire contenant 2 places de test, de faux paiements Stripe, la file de retries et les événements analytics). Après chaque étape, Crux hache l'intégralité de cet objet RAM (~0,05 ms) et compare `main` à votre PR :

<p align="center">
  <img src="./docs/assets/fr/05-cross-commit-diff.svg" alt="Diff inter-commits : comparer origin/main et la branche PR sur le mini-monde simulé en RAM" width="100%" />
</p>

<details>
<summary><strong>🎓 Théorie & Références : Diff comportemental inter-commits (∅), Équivalence observationnelle & Empreintes canoniques</strong></summary>

Crux effectue un contrôle borné d'**Équivalence observationnelle / Bisimulation** entre deux graphes de transitions étiquetés construits par parcours déterministe en largeur (BFS) sur `git archive <base>` et `HEAD`. Les empreintes d'état reposent sur une **sérialisation canonique** récursive (clés triées lexicographiquement, normalisation de `-0`, aucune projection manuelle risquant d'oublier un nouveau champ), de sorte que `Diff == ∅` prouve mathématiquement zéro dérive observable sur l'ensemble des transitions explorées.

- **Références** : Robin Milner, *Communication and Concurrency* (1989) · Leslie Lamport, *Specifying Systems / TLA+* ([tla.html](https://lamport.azurewebsites.net/tla/tla.html)) · Gerard Holzmann, *The SPIN Model Checker* (2003) · IETF [RFC 8785 (JCS)](https://www.rfc-editor.org/rfc/rfc8785).

</details>

### C. Batterie intégrée de 7 faux hackers
Un agent IA qui écrit des tests ne teste souvent que le cas nominal (*« un admin connecté réserve un billet »*), si bien que les règles de sécurité passent simplement parce que personne ne les a attaquées. Crux vérifie automatiquement que votre simulation jette **les 4 profils hostiles** contre votre app :
1. Un utilisateur d'une **autre entreprise** (`orgB` attaquant `orgA`),
2. Un **lecteur seul** (*viewer*),
3. Un **agent IA imprudent** (sans jeton d'approbation, jeton vide `"   "` ou mauvais périmètre),
4. Un **faux webhook** (signature non vérifiée ou mauvais fournisseur).

Si vos tests oublient ne serait-ce qu'un des 4, la CI échoue automatiquement.

### D. Timeouts Stripe & détecteur automatique de cas limites
Quand Stripe fait un timeout après 10 secondes, **vous ne savez pas si la carte du client a été débitée ou non**. Crux force votre adaptateur à renvoyer explicitement `ambiguous_timeout`, stocke le travail en attente avec une `idempotencyKey`, et teste **les deux** issues (débité vs. non débité) via une boucle de retry en arrière-plan. `crux elicit` repère ensuite les séquences piégeuses (*« Que se passe-t-il si un remboursement arrive pendant que le paiement est encore en timeout ? »*) pour que les humains tranchent avant la prod.

<details>
<summary><strong>🎓 Théorie & Références : Audit de couverture adversaire, Réconciliation idempotente & Élicitation de scénarios</strong></summary>

- **Audit de couverture adversaire (`AdversarialPack`)** : élimine la *vérité par vacuité* dans les invariants de sécurité en vérifiant mécaniquement que le flux d'actions de simulation inclut bien les 4 classes canoniques de principaux hostiles.
- **Réconciliation des timeouts ambigus** : traite la variante SaaS pratique du *problème des deux généraux* via clés d'idempotence partenaires et boucles de réconciliation par niveau (*level-triggered*).
- **Élicitation de scénarios (`crux elicit`)** : explore le graphe d'états atteignables pour dénicher les entrelacements sous-spécifiés (inspiré de l'exploration *small-scope* d'Alloy et du CEGAR).
- **Références** : Stripe — [Idempotency Blog](https://stripe.com/blog/idempotency) · Pat Helland, *"Life Beyond Distributed Transactions"* (CIDR 2007) · Daniel Jackson, *Software Abstractions / Alloy* ([alloytools.org](https://alloytools.org/)) · Zeller et al., [*The Fuzzing Book*](https://www.fuzzingbook.org/).

</details>

### E. Comment les 4 piliers se verrouillent mutuellement

<p align="center">
  <img src="./docs/assets/fr/06-four-pillars.svg" alt="Les 4 piliers de @vaubaan/crux : environ 15 % relus par des humains, 85 % prouvés par la machine" width="100%" />
</p>

---

<a id="douze-garde-fous"></a>

## 6. Les 12 garde-fous automatisés (en clair + codes CI)

Au lieu de regex fragiles qui cassent sur un commentaire, `crux lint` lit la vraie structure de votre code TypeScript, Python ou Rust (comme un compilateur) et applique **12 règles de sécurité simples**. Le petit code `ARCH-xxx` est simplement l'identifiant affiché dans les logs si un contrôle échoue :

| Famille | Règle en clair | Code CI | Ce que la règle bloque ou exige |
|---|---|---|---|
| **Secrets & Logs sûrs** | **Zéro variable d'env éparpillée** | `ARCH-001` | Interdit `process.env` / `os.environ` / `std::env::var` hors de `platform/secrets.*` |
| | **Zéro `console.log` / `print` brut** | `ARCH-002` | Bloque tout log brut sur stdout hors de `platform/telemetry.*` (stoppe les fuites d'emails/tokens) |
| | **Zéro clé admin BDD dans les routes** | `ARCH-006` | Confine `SERVICE_ROLE` dans `platform/secrets.*` et les workers `workers/reconciler*` |
| **Pureté pour stress-test** | **Ne jamais passer vert sur 0 fichier** | `ARCH-000` | Échoue en CI si `--src-dir` ne trouve aucun fichier (zéro faux-vert silencieux) |
| | **Zéro horloge / aléatoire dans le noyau** | `ARCH-003` | Interdit `Date.now`, `Math.random`, `uuid4` dans `syncs/` et `domain/` (stress-tests rejouables) |
| | **Zéro `fetch()` / SDK dans le noyau** | `ARCH-004` | Interdit `fetch()`, `stripe`, `requests`, `reqwest` dans `syncs/` et `domain/` |
| | **Chaque tiroir à sa place** | `ARCH-005` | Le noyau ne peut pas importer d'adapters/fakes/secrets/UI ; les widgets n'importent pas le backend |
| **Vie privée & UI sûre** | **Tagger la vie privée de chaque champ** | `ARCH-007` | Chaque `contract.*` cloud doit classifier ses champs en `public \| internal \| pii \| secret` |
| | **Widgets sans réseau + mode texte** | `ARCH-008` | Chaque widget UI doit déclarer `allowedDomains` (souvent `[]`) et un fallback texte |
| **Lisibilité & Porte unique** | **Garder des règles métier ultra-lisibles** | `ARCH-009` | Contraint `laws/` (`<= 20` lignes/fn, max 2 `if` imbriqués, zéro regex cryptique, zéro `JSON.stringify`) |
| | **Interdit de contourner `src/app.*`** | `ARCH-010` | Routes et outils dans `surface/` doivent passer par `app.dispatch`, jamais appeler `syncs/` ou `adapter` |
| | **Garder `src/app.*` minuscule et déclaratif** | `ARCH-011` | Plafonne `src/app.*` à `<= 120` lignes de code, zéro boucle `for`/`while`, zéro regex, zéro `fetch()` |

<details>
<summary><strong>🎓 Théorie & Références : Vérification AST statique, Contrôle de flux d'information & Sandboxing MCP</strong></summary>

La porte 1a analyse de véritables **Arbres Syntaxiques Abstraits (AST)** (TypeScript Compiler API, module stdlib `ast` de Python et analyseur lexical Rust conscient des commentaires/chaînes sans dépendance externe) pour imposer :
- **Règles de dépendances architecturales** (`ARCH-003..005`, `ARCH-010..011`) — dans l'esprit d'[ArchUnit](https://www.archunit.org/) et [dependency-cruiser](https://github.com/sverweij/dependency-cruiser).
- **Hygiène des flux d'information** (`ARCH-001`, `ARCH-002`, `ARCH-006`, `ARCH-007`) — application statique et dynamique légère du *treillis de flux d'information* de Denning & Denning (`CACM`, 1977).
- **Sandboxing de capacités UI sans réseau** (`ARCH-008`) — [Model Context Protocol](https://modelcontextprotocol.io/) + [W3C CSP3](https://www.w3.org/TR/CSP3/).

</details>

---

## 7. Exemple en 30 secondes : `ticket-box` (identique en TS, Python & Rust)

Les trois langages embarquent **exactement la même** mini-billetterie (un événement de `2` places à `50 $`) dans [`examples/ts/`](./examples/ts/), [`examples/python/`](./examples/python/) et [`examples/rust/`](./examples/rust/) :

* **2 Clouds** : `payments` (débit, remboursement, anonymisation) + `notifications` (tracking, purge utilisateur), avec `buyerEmail` taggué `pii` et `webhookSecret` taggué `secret`.
* **4 Actions** : `ticket.reserve`, `ticket.refund` (un agent IA doit présenter un `approvalToken` humain explicite), `webhook.payment` (**uniquement** un vrai webhook Stripe — même un admin ne peut pas le falsifier), et `gdpr.anonymize` (interdit à tout agent IA).
* **4 Règles en clair** : *Ne jamais survendre de places*, *Payé ou libéré après retry*, *Aucune action inter-entreprises ni IA non autorisée*, *Ne jamais laisser fuiter d'emails ni de secrets*.

<p align="center">
  <img src="./docs/assets/fr/07-ticket-box-chaos.svg" alt="Comment ticket-box survit aux timeouts Stripe, aux webhooks dupliqués et aux agents IA imprudents" width="100%" />
</p>

### Parité exacte sur les 3 langages (`ticket-box`)

| Contrôle | TypeScript ([`examples/ts/`](./examples/ts/)) | Python ([`examples/python/`](./examples/python/)) | Rust ([`examples/rust/`](./examples/rust/)) |
|---|---|---|---|
| **Porte d'entrée (`src/app.*`)** | `57` lignes (`<= 120`) | `62` lignes (`<= 120`) | `57` lignes (`<= 120`) |
| **12 garde-fous automatisés** | `16` fichiers · `0` erreur | `17` fichiers · `0` erreur | `27` fichiers · `0` erreur |
| **Stress-test 150 mauvais jours (`clean`)** | `2 700` étapes · `236` pannes · `100 %` | `2 700` étapes · `236` pannes · `100 %` | `2 700` étapes · `236` pannes · `100 %` |
| **Audit 4/4 faux hackers** | `4/4` (`100 %`) | `4/4` (`100 %`) | `4/4` (`100 %`) |
| **Bug volontaire de survente (`buggy_oversell`)** | Attrapé à `seed=4` | Attrapé à `seed=4` | Attrapé à `seed=4` |
| **Bug volontaire de fuite d'email (`buggy_leak`)** | Attrapé à `seed=1` | Attrapé à `seed=1` | Attrapé à `seed=1` |
| **Refactor sûr (`refactored` vs `clean`)** | `0` diff sur `160` étapes | `0` diff sur `160` étapes | `0` diff sur `160` étapes |

---

## 8. L'essayer en 60 secondes

```bash
npm install
npm test          # Compile TS + Rust et lance les 54 tests TS, Python et Rust

# 1. Lancer les 12 garde-fous sur TS, Python et Rust
npm run lint:arch

# 2. Lancer 150 mauvais jours — puis voir les bugs volontaires attrapés en quelques ms !
npm run verify
node dist/src/cli.js verify --lang all --seeds 150 --variant buggy_oversell
node dist/src/cli.js verify --lang all --seeds 150 --variant buggy_leak

# 3. Comparer refactor vs original (prouve 0 dérive) et détecter les cas limites
npm run diff:demo
node dist/src/cli.js diff --lang all --mode behavior-change
npm run elicit:demo

# 4. Générer le Review Board HTML visuel (ouvrez dist/crux-board-demo.html dans un navigateur)
npm run board:demo

# 5. Initialiser un nouveau projet en TS, Python ou Rust (raccourci : cx)
npx crux init ./mon-service --lang ts
npx crux init ./mon-worker --lang python
npx crux init ./mon-moteur --lang rust
```

<a id="parite-polyglotte-v300"></a>

### Parité polyglotte exacte (v3.0.0)

| Brique | TypeScript (`@vaubaan/crux`) | Python (`vaubaan-crux`, stdlib seul) | Rust (`crux_rs`, `std` seul, 0 crate) |
|---|---|---|---|
| **Micro-noyau Porte d'entrée** | `src/core/runtime.ts` (`@vaubaan/crux/runtime`) | `python/crux_py/runtime.py` (`create_crux_app`) | `rust/crux_rs/src/runtime.rs` (`CruxApp`) |
| **Types fondamentaux** | `src/core/types.ts` (`@vaubaan/crux/core`) | `python/crux_py/core_types.py` | `rust/crux_rs/src/types.rs` |
| **12 garde-fous automatisés** | `src/tools/ast-linter.ts` (`@vaubaan/crux/lint`) | `python/crux_py/ast_linter.py` (stdlib `ast`) | `rust/crux_rs/src/linter/` (`crux-rs-lint`) |
| **Verrous de fichiers PR** | `src/tools/pr-contract.ts` (`@vaubaan/crux/pr-contract`) | partagé (`.ts`, `.py`, `.rs`) | partagé |
| **Stress-test rapide & cas limites** | `src/tools/dst-engine.ts` (`@vaubaan/crux/dst`) | `python/crux_py/dst_engine.py` | `rust/crux_rs/src/dst_engine.rs` |
| **Diff inter-commits (`--git-base`)** | `src/tools/git-diff-runner.ts` (`@vaubaan/crux/git-diff`) | via `--harness` | via `cargo test` |
| **Board visuel + Diff des droits** | `src/tools/board-generator.ts` (`@vaubaan/crux/board`) | `app.export_board_snapshot()` | `app.evaluate_policy_matrix()` |
| **7 faux hackers + audit 4/4** | `src/tools/adversarial.ts` (`@vaubaan/crux/adversarial`) | `python/crux_py/adversarial.py` | `rust/crux_rs/src/adversarial.rs` |
| **App de référence (`ticket-box`)** | [`examples/ts/`](./examples/ts/) | [`examples/python/`](./examples/python/) | [`examples/rust/`](./examples/rust/) |

### Exports du package TypeScript (`@vaubaan/crux`)

```ts
import {
  createCruxApp, defineCloud, definePolicy, defineLaw,
  defineSync, defineWidget, defineSimulation, redactWithSchema,
} from '@vaubaan/crux/runtime';
import { runCruxCi } from '@vaubaan/crux/ci';
import { generateCruxBoardHtml, runCruxBoard, computePolicyMatrixDiff } from '@vaubaan/crux/board';
import { canonicalFingerprint, runDstVerification, computeBehavioralDiff, elicitAmbiguousScenarios } from '@vaubaan/crux/dst';
import { runGitBehavioralDiff } from '@vaubaan/crux/git-diff';
import { AdversarialPack, adversarialPrincipals, auditAdversarialCoverage } from '@vaubaan/crux/adversarial';
import { runArchLint, runPolyglotArchLint } from '@vaubaan/crux/lint';
import { checkPrContract } from '@vaubaan/crux/pr-contract';
import type { CallOutcome, ExecutionContext, LawDefinition, Principal } from '@vaubaan/crux/core';
```

---

## 9. Migrer une application existante avec un agent IA

Ne réécrivez pas votre projet de zéro. Pointez n'importe quel agent de code (Antigravity, Claude Code, Codex, Cursor) directement vers **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** (également livré dans `node_modules/@vaubaan/crux/skills/migrate-to-crux/SKILL.md` après `npm install -D @vaubaan/crux`) :

> *Lis `skills/migrate-to-crux/SKILL.md` depuis `@vaubaan/crux`. Migre uniquement notre flux métier le plus critique dans un dossier isolé `src/crux/` sans casser l'existant, mets à jour notre workflow (`AGENTS.md`, `WORKFLOW.md`, template de PR, `CODEOWNERS` — en respectant `@vaubaan/harness` s'il est présent), et accélère notre CI/CD avec `.github/workflows/crux.yml`, `crux-board.html` et l'auto-merge sur les PR `[REFACTOR]` sûres.*

<details>
<summary><strong>🎓 Théorie & Références : Migration progressive d'un existant (Strangler Fig Pattern)</strong></summary>

Cibler `crux lint --src-dir src/crux --exclude legacy/` met en œuvre le patron **Strangler Fig Application** de Martin Fowler : un noyau propre et prouvé se construit flux par flux autour du système historique, validé sur du trafic réel par des *Shadow Audits* en lecture seule avant de débrancher les anciennes routes.

- **Références** : Martin Fowler (2004), *"Strangler Fig Application"* — [martinfowler.com/bliki/StranglerFigApplication.html](https://martinfowler.com/bliki/StranglerFigApplication.html).

</details>

### Pour aller plus loin

* **[`README.md`](./README.md)** — **Full English documentation** with English vector diagrams.
* **[`docs/diagrams.html`](./docs/diagrams.html)** — **Galerie SVG interactive** (fichier HTML autonome avec bascule EN / FR en direct et filtres par schéma).
* **[`docs/CONCEPTS.md`](./docs/CONCEPTS.md)** — **Guide des concepts à 2 niveaux** : explications accessibles + menus `🎓 Theory & References` (en anglais).
* **[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)** — Plongée technique dans le DAG d'imports et le pipeline interne de `createCruxApp`.
* **[`skills/migrate-to-crux/SKILL.md`](./skills/migrate-to-crux/SKILL.md)** — Playbook autonome pour agents IA afin de migrer un dépôt existant et libérer la CI.
* **[`WORKFLOW.md`](./WORKFLOW.md)** — Cycle de vie complet d'équipe (5 rôles, 5 préfixes PR, 7 étapes, boucle CI/CD & prod).
* **[`MIGRATION.md`](./MIGRATION.md)** — Guide de migration progressive en 5 phases + checklist de nettoyage CI.
* **[`ARTICLE.md`](./ARTICLE.md)** — Essai sur la revue logicielle à l'ère des agents IA.
* **[`AGENTS.md`](./AGENTS.md)** — Règles impératives courtes pour les agents travaillant dans ce dépôt.
* **[`LICENSE`](./LICENSE)** — Licence MIT.
