# À l'ère des agents de code, que doit encore regarder l'humain ?

*Pourquoi ni le « vibe coding », ni les specs Markdown, ni la preuve formelle intégrale ne suffisent en multi-cloud — et comment une forme normale d'architecture réinvente tout le cycle de vie logiciel.*

---

## 1. Le mur silencieux de 2026

En quelques trimestres, le coût marginal de production d'une ligne de code s'est effondré vers zéro. Un agent de code peut aujourd'hui générer un backend Next.js/Supabase, brancher Stripe, câbler des webhooks vidéo, écrire un script de transformation Excel et ouvrir une Pull Request de 1 400 lignes en trois minutes.

Et pourtant, toutes les équipes qui livrent réellement en production se heurtent au même mur : **produire du code ne coûte plus rien, mais lui faire confiance coûte plus cher qu'avant.**

Trois pathologies apparaissent quasi systématiquement dès qu'un produit grandit avec des agents :

1. **L'illusion de la code review humaine.** Personne ne relit sérieusement 1 400 lignes de glue SDK générées en série. La revue devient du *rubber-stamping* : on regarde la forme, on valide, et les bugs subtils passent en prod.
2. **Le *reward hacking* et l'entropie accélérée.** Pour faire passer un test qui échoue, un agent contourne une règle, affaiblit une assertion, lit un `process.env` sauvage, colle une clé `SUPABASE_SERVICE_ROLE_KEY` pour « régler » une erreur RLS, ou duplique un handler. En trois mois, la base de code pourrit sous les rustines.
3. **La mort des vieilles métriques.** Le nombre de lignes de code, la vélocité en PR et même le *line coverage à 95 %* ne veulent plus rien dire : un LLM peut atteindre 98 % de couverture en dix secondes avec des tests unitaires qui mockent tout et ne prouvent absolument rien.

---

## 2. Pourquoi les trois réflexes spontanés échouent

Face à ce mur, l'industrie a exploré trois réponses naturelles — chacune révélatrice, mais insuffisante :

### Réflexe 1 : « Inventons un langage de spécification formelle »
L'intuition est séduisante : écrire un petit monde de lois pures dans un DSL sur mesure, puis compiler le code et les tests à partir de là. Mais dans la pratique, on retombe toujours dans le même piège : soit le DSL reste de la littérature ambiguë, soit il grandit jusqu'à réinventer laborieusement ce qu'exprime déjà un langage de programmation normal — en ajoutant le pire défaut de l'ingénierie logicielle : **la dérive entre le modèle et le vrai code en production** (le benchmark *SysMoBench* mesure moins de 50 % de conformité entre modèles formels séparés et implémentations réelles à état).

### Réflexe 2 : « Écrivons des specs Markdown avant de prompter (SDD) »
Des outils comme Kiro, Spec Kit ou OpenSpec disciplinent utilement le contexte des LLMs. Mais du Markdown reste de la prose : aucune machine ne peut prouver qu'une spec Markdown ne contient pas de contradiction, qu'elle n'a pas oublié un cas d'erreur réseau, ni que le code généré la respecte encore six mois plus tard.

### Réflexe 3 : « Faisons tout prouver mathématiquement par l'IA (Vericoding) »
Les progrès de Dafny, Verus et Lean 4 sont spectaculaires sur des noyaux isolés (82 % en Dafny sur des fonctions seules dans le benchmark *Vericoding* de POPL 2026 ; moteur d'autorisation AWS Cedar). Mais dès qu'il faut **composer seulement 2 à 5 fonctions**, le benchmark **DafnyCOMP (ICLR 2026)** a servi une douche froide salutaire : les meilleurs modèles atteignent plus de 99 % de syntaxe valide, mais **s'effondrent sous les 7 % de vérification réussie**, principalement à cause de la fragilité des spécifications aux frontières. Prouver mathématiquement une application métier multi-cloud entière reste hors de portée aujourd'hui.

---

## 3. Le vrai problème : un logiciel moderne est un orchestrateur multi-cloud (qui casse à 2h du matin)

Regardons une stack réelle de 2026 : **Vercel + Supabase + Stripe + un hébergeur vidéo (Mux / Cloudflare Stream) + un worker custom de traitement Excel + PostHog**.

Ce système ne tombe presque jamais en panne sur un algorithme pur. Il tombe en panne à 2 heures du matin sur des interactions asynchrones et des frontières de confiance :

* **Webhooks en double ou dans le désordre** : Stripe livre `invoice.paid` deux fois et *avant* `checkout.session.completed` → le client est débité mais reste en plan gratuit.
* **Le « timeout ambigu »** : Vercel timeout pendant un `stripe.refund()` ou un `video.deleteAsset()`. Est-ce que le partenaire a exécuté la demande ou non ? Impossible de le savoir sans clé d'idempotence et réconciliation.
* **La ressource orpheline facturée** : un utilisateur supprime son cours pendant que sa vidéo est encore en `preparing` chez l'hébergeur. Deux minutes plus tard, le webhook `asset.ready` arrive et laisse une vidéo orpheline facturée à vie.
* **L'enchevêtrement secrets / identités / logs / RGPD** : un même humain possède quatre identifiants différents répartis sur quatre clouds, agit parfois via un **agent IA délégué**, et un `console.log` naïf dans un webhook fuite des données personnelles ou des tokens.

À cela s'ajoute une mutation majeure côté interface : avec **[MCP Apps (SEP-1865)](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/)** et **[A2UI](https://a2ui.org/)**, le Web devient massivement **headless**. 90 % des pages CRUD (listes, formulaires, confirmations) n'ont plus besoin d'exister en tant que frontends stateful : les clients IA consomment directement nos endpoints MCP typés. Seuls survivent les **10 % de widgets non triviaux** (un studio vidéo, un inspecteur Excel, un checkout) — qui doivent être des vues pures sandboxées, sans état durable local.

---

## 4. La solution : pas un nouveau langage — une Forme Normale en 6 dossiers

Plutôt que d'inventer un langage de spécification, posons une question d'architecte : **si l'on peut refactoriser un code fonctionnel en TypeScript standard autant de fois qu'on le souhaite, existe-t-il une forme canonique qui rend la vérité métier évidente pour l'humain et mécaniquement vérifiable par la machine ?**

En combinant trois percées récentes — **Concepts & Synchronizations / Foundry** du MIT CSAIL (2026), la **simulation déterministe (DST)** directement sur le vrai code à la **Stateright / Antithesis**, et le **diff sémantique** popularisé par AWS (nov. 2026) — cette forme normale tient en **6 dossiers stricts** :

1. **`platform/` (L'Enveloppe de Confiance & Télémétrie)** : on ne nie pas la complexité des secrets, des identités multi-cloud, des logs et du tracking — on la **confine** ici. `process.env` est interdit partout ailleurs par linter AST. Les credentials sont injectés à privilège minimal par adapter (`SUPABASE_SERVICE_ROLE_KEY` est banni des routes utilisateurs). Chaque champ de contrat porte une unique classification (`public | internal | pii | secret`) qui pilote automatiquement la redaction des logs, OpenTelemetry, FinOps, le consentement analytics et l'export de traces de prod rejouables en local.
2. **`clouds/` (La Fractalité Multi-Cloud)** : chaque service partenaire (Stripe, Video Host, Worker Excel, Analytics) et notre propre base (Supabase) expose trois fichiers :
   * `contract.ts` (état abstrait observable, commandes, événements, tags PII et `CallOutcome<T> = ok | rejected | ambiguous_timeout`),
   * `fake.ts` (automate fidèle en mémoire modélisant pannes, doublons et désordre),
   * `adapter.ts` (vrai SDK scopé + signature raw-body + clé d'idempotence + reconciler).
3. **`syncs/` (Orchestration pure & Obligations)** : zéro `fetch`, zéro `console.log`, zéro `Date.now()`. Uniquement des transitions déterministes qui distinguent les **effets critiques à obligation `pending`** (qui doivent finir par converger vers `settled`) des **effets `Sink` best-effort** (ex. PostHog, dont l'indisponibilité ne bloque jamais un paiement).
4. **`domain/` (Calculs purs & Autorisation default-deny)** : ici vivent les algorithmes sans I/O (ex. le moteur de calcul Excel, testé par *Property-Based Testing* et *Golden Datasets*) ainsi que `policies.ts` (autorisation déclarative à la AWS Cedar, distinguant nativement `user`, `agent` délégué avec `approvalToken`, `webhook` et `system`).
5. **`laws/` (La surface de vérité humaine)** : quelques dizaines de lignes d'invariants de sûreté (*« accès Pro ⇔ abonnement Stripe actif »*, *« zéro vidéo facturée orpheline »*), de sécurité (*« isolation multi-tenant »*, *« aucun agent ne supprime/rembourse sans approbation humaine »*), de conformité RGPD (*« zéro tracking sans consentement »*, *« purge en cascade complète »*) et de vivacité (*« zéro obligation bloquée indéfiniment »*).
6. **`surface/` (Endpoints MCP & Widgets Purs)** : les tools MCP dérivés directement des actions de `syncs/`, et uniquement les quelques MCP Apps (`ui://`) non triviales avec CSP minimale verrouillée en CI et fallback texte obligatoire.

**Propriété décisive :** le moteur de simulation déterministe (DST) exécute **le vrai code TypeScript de `syncs/` et `domain/policies.ts`** contre les `fakes/` sous des centaines de seeds de chaos — en quelques secondes, avec zéro secret et zéro coût réseau. **Il n'y a plus aucune dérive entre la spec et le code, parce que le code exécuté est le modèle vérifié.**

---

## 5. Réinventer tout le cycle de vie logiciel

Cette forme normale transforme radicalement la façon dont humains et agents travaillent ensemble :

### Un Git Flow à 5 contrats de PR (et la fin du *reward hacking*)
On sépare strictement la **Loi** de l'**Implémentation** et du **Refactoring** :
* **`[LAW]` & `[PLATFORM]`** : seuls habilités à modifier `laws/`, `platform/`, `policies.ts` et `contract.ts`. **Validation humaine obligatoire, jamais d'auto-merge.**
* **`[IMPL]`** : implémente `syncs/`, `domain/` et `adapters/`. La CI bloque techniquement toute tentative de toucher `laws/` ou `platform/`.
* **`[REFACTOR]`** : réorganise le code interne. Si la CI prouve que le **Behavioral Diff est vide (`Diff == ∅`)** — exactement le même graphe de transitions observables — la PR est **auto-mergeable sans review humaine**. L'entropie IA est combattue en continu par un agent jardinier sans saturer l'équipe.
* **`[WIDGET]`** : touche uniquement `surface/widgets/` et `surface/design/`, vérifié par snapshots sur les 5 états canoniques (`idle`, `pending`, `settled`, `rejected`, `ambiguous_timeout`) et audit strict de CSP.

### Le Cockpit Humain en 5 minutes
Pour valider une PR `[IMPL]`, l'humain cesse de scroller 1 200 lignes de glue. Après le passage des portes CI et de 3 agents de review indépendants (*Spec Red-Teamer*, *Sécurité & FinOps*, *Entropie*), l'humain inspecte uniquement :
1. Le **Diff de Lois & Contrats** (le cas échéant),
2. Le **Behavioral Diff** (transitions réellement ajoutées ou supprimées),
3. **2 à 3 micro-scénarios ambigus élicités** automatiquement (approche *MIT Foundry*) où il clique *Autorisé / Interdit* pour figer la règle métier,
4. Les éventuelles alertes rouges Sécurité / Coût / CSP.

### Neutraliser les 4 dérives — jusqu'en production
* **Spec ↔ Code Drift** : éliminé par construction (le DST exécute le vrai code).
* **Fake ↔ Real Cloud Drift** : contrôlé par **Shadow Replay** quotidien de vrais webhooks anonymisés rejoués contre `adapter.ts` et `fake.ts` en CI.
* **Prod State Drift** : réparé par un **Reconciler-as-Code** qui évalue en production toutes les 15 minutes les **mêmes prédicats** que `laws/`.
* **Intent ↔ Reality Drift** : surveillé par *Trace Mining*, et chaque incident de prod s'exporte en **trace déterministe rejouable en 1 commande** dans le simulateur DST local.

---

## 6. Le nouveau métier d'ingénieur logiciel

L'ingénieur logiciel post-IA n'est plus un maçon qui pose chaque brique — et encore moins un inspecteur épuisé qui tente de relire à l'œil nu des milliers de briques posées par des robots.

Son rôle redevient fondamentalement architectural et juridique : **définir les lois du monde, tracer les frontières de confiance, arbitrer les cas limites ambigus et garder la main sur les métriques qui comptent vraiment** (survie au chaos, fidélité des clouds, taux de dérive en production et pureté des frontières).

Le reste — la plomberie, les migrations d'adapters, les refactorings à diff comportemental nul, la génération des écrans CRUD — peut enfin être confié aux machines en toute sérénité.

---

*Pour mettre ce modèle en pratique dès aujourd'hui sans réécriture big-bang, consultez [WORKFLOW.md](./WORKFLOW.md) (constitution opérationnelle complète), [MIGRATION.md](./MIGRATION.md) (migration incrémentale en 5 paliers) et le kit CLI `crux` — **Review the crux. Prove the rest.***
