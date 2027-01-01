# 2 · Adopter Crux dans un dépôt existant

[Accueil](../../README.fr.md) · [1 Visite](./1-start.md) · **2 Adopter** · [3 Concepts](./3-concepts.md) · [4 Référence](./4-reference.md) · [5 Confiance](./5-trust.md) · [English](../en/2-adopt.md)

On ne convertit pas une base de code. On déplace un flux à la fois, et chaque étape se rentabilise seule.

![Adopter Crux en cinq étapes](../assets/fr/06-adoption.svg)

## Étape 1 — Essayer l'exemple (10 minutes)

Faites la [visite](./1-start.md). Le but est d'avoir vu une loi, une question et un verdict avant de toucher à votre code.

## Étape 2 — Écrire les lois d'un flux (une demi-journée, une personne)

Choisissez le flux où une erreur coûte le plus : paiements, permissions, suppression de données. Écrivez ce qui doit tenir en phrases simples, avant tout contrôle :

> Un acheteur n'est jamais débité deux fois pour le même billet.
> Une fois le calme revenu, un billet est confirmé exactement quand son paiement est encaissé.

Cinq à dix phrases suffisent pour commencer. C'est la seule étape qui ne se délègue pas : ces phrases sont ce qu'un humain approuvera désormais.

<details>
<summary><strong>Comment trouver de bonnes lois</strong></summary>

- **Argent et stock** : qu'est-ce qui doit tomber juste une fois tout réglé ?
- **Permissions** : qui ne doit jamais pouvoir modifier quoi ? Utilisez `world.last` pour le dire.
- **Réponses** : quand le système répond « complet » ou « fait », qu'est-ce qui doit être vrai ?
- **Effacement et vie privée** : après une demande de suppression, où la donnée doit-elle être absente ?
- **Ce qui ne change plus** : qu'est-ce qui est définitif une fois atteint (une acceptation, un remboursement, une exécution enregistrée) ? Comparez `world.prev`, l'état avant le pas, avec `world.state`. Pour comparer une réponse avec ce qu'une commande antérieure a déclaré, cherchez-la dans `world.history`, toutes les commandes de l'exécution.
- **Vivacité** : qu'est-ce qui ne peut jamais rester « en attente » pour toujours ?

Préférez des lois `settled` pour les totaux, et des lois `always` pour ce qui ne doit pas être faux même un instant.

</details>

## Étape 3 — Déplacer ce flux dans des actions (un à trois jours, des agents)

Créez l'arborescence à côté de votre code existant. Rien d'autre n'a besoin de bouger.

```text
crux.config.json
src/
  app.ts            câblage                (spec)
  policy.ts         qui peut faire quoi    (spec)
  laws/             vos phrases            (spec)
  actions/          la logique du flux     (pure)
  domain/           état et fonctions      (pure)
  clouds/<nom>/
    contract.ts     opérations, champs     (spec)
    fake.ts         modèle en mémoire      (sim)
    adapter.ts      le vrai appel          (edge)
  sim.ts            scénarios              (sim)
```

L'arborescence est la même avec des fichiers `.py` ou `.rs`. Le langage se lit sur l'extension de l'entrée `sim` de `crux.config.json`. En Rust, `src/lib.rs` et les fichiers `mod.rs` de `clouds/` sont aussi des fichiers spec, et les lois tiennent en général dans un seul fichier, `src/laws.rs`.

Donnez à l'agent les lois et cette consigne : *rends `npx crux check` vert sans rien modifier dans la zone spec*. La boucle est rapide, quelques secondes par exécution sur l'exemple, donc l'agent peut itérer seul.

Trois choses remontent généralement pendant cette étape :

1. **Les réponses perdues ou en erreur.** Le moteur fait disparaître des réponses de fournisseurs et leur fait répondre des erreurs. Un code sans chemin de relance viole aussitôt les lois `settled`.
2. **Les entrées cachées.** Un `Date.now()` ou une lecture d'environnement est signalé avec fichier et ligne. Remplacez-le par `ctx.now`, ou passez la valeur dans l'entrée de l'action.
3. **Les questions.** `npx crux questions` liste les comportements qu'aucune loi ne couvre. Apportez-les à la personne qui a écrit les lois.

Votre code existant appelle le nouveau flux par le runtime de production, et seulement par lui :

```ts
import { createRuntime } from '@vaubaan/crux';
const runtime = createRuntime(app, { adapters, store });
await runtime.dispatch({ action: 'ticket.reserve', input, who });
```

**Fonctions Edge, Deno, navigateurs.** `@vaubaan/crux` contient aussi le moteur de simulation, qui a besoin de Node. Le code de production empaqueté pour une autre plateforme importe à la place `@vaubaan/crux/runtime` : le noyau, le runtime, `defineApp`, `defineAction`, `defineCloud`, `defineLaw` et les types, sans aucun module Node (il s'empaquette avec esbuild `platform: "neutral"`). Importez-le dans tous les fichiers que le paquet atteint, l'application, ses actions, ses lois et ses contrats compris. Seuls `src/sim.*` et les faux ont besoin de `@vaubaan/crux`. Dans la simulation, les deux noms donnent le même code.

<details>
<summary><strong>Le même appel en Python et en Rust</strong></summary>

```python
from crux import create_runtime
runtime = create_runtime(app, adapters={"payments": payments_adapter(url, key)}, store=store)
runtime.dispatch({"action": "ticket.reserve", "input": input, "who": who})
```

```rust
use crux::{create_runtime, Command};
let mut runtime = create_runtime(app(), vec![("payments", payments)], store, Box::new(now));
runtime.dispatch(command)?;   // un crux::Command : action, input, who, tenant
```

Chaque langage a son propre noyau et son propre runtime, installés avec son gestionnaire de paquets. Le vérificateur est la même commande pour les trois.

</details>

<details>
<summary><strong>Un stockage pour la production</strong></summary>

Le projet de départ utilise un stockage en mémoire. Un vrai stockage implémente une seule fonction, `transact` : lire ce qui est enregistré, laisser le runtime calculer la valeur suivante, l'écrire, le tout dans une transaction qui exclut les autres écrivains. Ce qui est enregistré est une seule valeur JSON : l'état, les effets qui attendent encore une réponse, et le compteur de commandes.

```ts
// Un stockage par unité d'état. Ici : une ligne par drop, verrouillée le temps d'une étape.
const storeFor = (sql: Sql, dropId: string): Store<State> => ({
  transact: (step) =>
    sql.begin(async (tx) => {
      const [row] = await tx`select saved from crux_state where id = ${dropId} for update`;
      const { save, value } = step(row?.saved);
      if (save) await tx`insert into crux_state (id, saved) values (${dropId}, ${tx.json(save)})
                         on conflict (id) do update set saved = excluded.saved`;
      return value;
    }),
});

const runtime = createRuntime(app, { adapters, store: storeFor(sql, dropId), timeouts: { compute: 120_000 } });
await runtime.recover();                 // livrer ce qu'un processus précédent a laissé en attente
await runtime.dispatch({ action: 'drop.accept', input, who });
```

C'est une esquisse pour PostgreSQL, pas du code exécuté par la suite de tests. Ce que le runtime garantit au-dessus d'un tel stockage, lui, est testé :

- **Un stockage porte un seul état** : un client, une commande, un drop. Un runtime ne coûte rien : créez-en un par requête, lié à la clé sur laquelle vous travaillez.
- **Rien ne se perd lors d'un crash.** Un effet est enregistré avec l'état qui l'a décidé, et retiré dans la même transaction que celle qui applique sa réponse. `recover()` livre à nouveau ce qu'un processus mort a laissé : appelez-le au démarrage d'un processus, et périodiquement si vos processus sont des fonctions de courte durée.
- **Trouver ce qui est en attente.** Avec un stockage par clé, `recover()` ne voit que sa propre clé. Une tâche planifiée a besoin de la liste des clés qui ont encore des effets en attente, et c'est une question pour votre base, pas pour l'interface du stockage : `select id from crux_state where jsonb_array_length(saved->'outbox') > 0`, avec un index partiel sur la même condition. Lancez `recover()` sur un runtime pour chaque clé renvoyée.
- **La livraison est « au moins une fois ».** Après un crash, un adapter peut être appelé deux fois avec le même effet : utilisez `effect.key` comme clé d'idempotence auprès du fournisseur.
- **Un effet sans `reply` peut se perdre.** Rien ne recevrait son échec : il quitte donc la liste des effets en attente dès que son adapter a été appelé, même si l'appel a échoué ou expiré. La simulation perd aussi ces effets : une loi qui a besoin de leur livraison y échoue. Le runtime signale la perte à `log` sous la forme `{ event: 'effect_lost', cloud, op, key, status }`, sans le texte de l'erreur, qui n'est pas masqué. La clé y figure telle quelle, sans masque : une clé ne doit contenir ni secret ni donnée personnelle. Quand l'effet doit aboutir, donnez-lui une action de réponse et un réconciliateur dans `settle` qui le redemande.
- **`ctx.seq` continue** à partir du compteur enregistré, dans n'importe quel processus.
- **Plusieurs processus peuvent écrire**, à condition que la transaction du stockage soit exclusive (`for update` ci-dessus). L'appel à l'adapter a lieu hors de toute transaction : un fournisseur lent ne tient donc aucun verrou.
- **Délais.** Un adapter qui met plus de 10 secondes reçoit la réponse `timeout`. Réglez `timeoutMs`, ou `timeouts` par cloud pour un fournisseur lent par nature. En Python et en Rust, les adapters portent leurs propres délais.
- **Choisir la clé.** La clé du stockage est votre frontière de cohérence. Doit tenir dans un seul état tout ce qu'une action lit et écrit d'un seul geste, et tout ce qu'une même loi mentionne : la simulation ne voit qu'un état, et une loi ne dit rien entre deux clés. Prenez la plus petite unité qui contient vos invariants. Une clé trop large coûte de la contention (un écrivain à la fois) et un état lourd. Entre deux clés, il n'y a qu'un effet dont l'adapter appelle l'autre runtime : cohérence à terme, aucune loi commune.
- **Garder les gros contenus hors de l'état.** L'état est chargé, copié et comparé à chaque commande et à chaque pas de simulation. Mettez-y des références (empreintes, numéros, tailles) et laissez les contenus aux adapters ; dans les faux clouds, un petit substitut par empreinte suffit.
- **Un état projeté depuis vos tables.** `saved` n'a pas à être un blob : vous pouvez le reconstruire depuis un schéma relationnel et y réécrire le résultat, tant que le verrou, la lecture et l'écriture sont dans la même transaction, et que relire après écriture redonne exactement l'état décidé par le noyau. Testez cet aller-retour sur des états issus de la simulation. Cette projection est du code edge : Crux ne la vérifie pas. Une contrainte SQL qui rejette une écriture est un bug à traiter (une loi manque, ou la projection diverge), pas un cas normal.
- **Vérifier votre stockage.** `checkStore(sim, makeStore)` prend les états qu'une simulation traverse réellement, écrit chacun dans votre stockage, le relit et compare. Lancez-le dans vos propres tests, contre la vraie base, avec un stockage vide par exécution : `const { issues } = await checkStore(sim, (seed) => storeFor(sql, `test-${seed}`))`. Chaque écart indique le chemin fautif (`state.tickets.t1.price`), et une contrainte SQL qui refuse une écriture y apparaît aussi. Une app qui a des [parties extérieures](#outside) passe aussi `prepare`. Disponible en TypeScript.

</details>

<a id="outside"></a>
<details>
<summary><strong>Des faits qu'un autre flux possède encore</strong></summary>

Quand vous migrez un flux à la fois, son état peut contenir des faits qu'un flux pas encore migré possède : les membres d'une équipe, rechargés depuis les tables des accès à chaque transaction. Déclarez ces clés de premier niveau sous `outside` dans l'app, avec une phrase qui dit qui possède chacune :

```ts
defineApp<State>({
  ...,
  outside: { members: 'Membres du pipeline, possédés par le flux des accès tant qu’il n’est pas migré.' },
});
```

- **Aucune action ne peut les changer.** La simulation le vérifie après chaque étape (loi intégrée `crux/outside-untouched`), et le runtime refuse une telle étape avec `CruxError('outside_part_changed')` sans rien en enregistrer. Le runtime compare l'état qu'une action a reçu avec celui qu'elle a rendu, jamais l'état enregistré avec le chargement suivant : le stockage recharge ces parties à chaque transaction, et elles peuvent changer entre-temps.
- **La sim les fait changer.** `environment` renvoie des changements candidats, sous forme de données : un `label`, la `part` extérieure, et sa nouvelle `value`. Le moteur les tire avec les scénarios, dans le même lot, et écarte ceux qui ne changeraient rien. Un changement d'environnement n'est pas une action : pas de politique, pas de ligne dans la matrice, pas de panne, pas de mutant. Il ne s'exécute jamais pendant que le système se calme. Il apparaît dans la trace comme `env members: carol leaves`, et dans `world.history` comme l'action `env:<label>` du principal `system:crux:environment`. Sans `environment`, les exécutions restent exactement ce qu'elles étaient.

```ts
const people = ['alice', 'bob', 'carol'];   // des identifiants fixes, ceux que votre stockage accepte
defineSim({
  app, fakes, scenarios, settle,
  environment: (world) => [
    ...people.filter((id) => !(id in world.state.members)).map((id) => ({ label: `${id} joins`, part: 'members', value: { ...world.state.members, [id]: emailOf(id) } })),
    ...people.filter((id) => id in world.state.members).map((id) => ({ label: `${id} leaves`, part: 'members', value: without(world.state.members, id) })),
  ],
});
```

- **Les valeurs viennent de votre sim.** Crux n'en invente jamais : choisissez-les parmi les personas déclarés, avec des identifiants que votre stockage accepte. Une valeur que le stockage refuse apparaît dans `checkStore`, à cette étape.
- **Une loi sur un fait qui peut désormais changer** le vérifie à l'étape qui compte. « L'auteur d'un dépôt est membre » devient : à l'étape qui enregistre le dépôt (`world.last.action === 'upload'`), l'auteur est dans `world.state.members`. Un retrait ultérieur ne la rend pas fausse. Crux n'exempte pas les étapes d'environnement des lois : ce serait cacher une action qui se fie à une adhésion disparue. Réécrivez ces lois dans la pull request qui ajoute l'environnement : la base exécute ses propres lois, sans environnement.
- **`checkStore` demande `prepare`.** Votre stockage lit ces parties dans les tables de l'autre flux, le test les y écrit donc d'abord :

  ```ts
  await checkStore(sim, (seed) => storeFor(seed), {
    prepare: async ({ seed, step, state, outside }) => {
      if (outside.members) await writeMembers(seed, outside.members);   // les parties qui ont changé ; toutes pour le premier état
      await writeStagingRows(seed, state);                               // des lignes qui ne sont pas du tout dans l'état
    },
  });
  ```

  `state` est exactement l'état que le `transact` suivant écrit, et chaque `prepare` est attendu avant ce `transact`, sans autre écriture entre les deux. La comparaison couvre toujours tout l'état, parties extérieures comprises : les relire de travers est aussi un bug. Sans `prepare`, une app qui a des parties extérieures reçoit un problème par exécution. Quand les identifiants sont des clés globales, donnez à chaque exécution un stockage vide : videz les tables à chaque exécution, ou un schéma par graine.
- **`outside` est un outil de migration.** Une partie en sort le jour où l'app en garde sa propre copie. Ses changements arrivent alors comme Crux modélise le monde extérieur : un événement d'un faux cloud, traité par une action de réponse mutée comme les autres. Cette pull request retire l'entrée de `outside` et les candidats d'environnement, ajoute le faux et l'action, et va à un humain, comme il se doit pour un changement de propriétaire.

Python : `define_app(..., outside={"members": "..."})`, et `define_sim(..., environment=...)` dont la fonction renvoie des éléments `change("carol joins", "members", {...})`. Rust : `App { ..., outside: vec![("members", "...")] }` et `Sim { ..., environment }`, une `fn(&World<S>) -> Vec<Change>` construite avec `Change::new(label, part, value)`. Quand l'app possède tout son état, écrivez `outside: vec![]` et `environment: |_| vec![]`.

</details>

La porte `contained` vous y tient. Un fichier de la zone edge, ou d'aucune zone, qui importe une action, une fonction du domaine ou un faux cloud fait échouer la vérification :

```text
  FAIL contained      code outside the container reaches the logic without going through the app: src/surface/http.ts imports src/actions/reserve.ts (pure)
```

La même ligne indique où vivent vos lignes de code. Au début d'une migration, la part vérifiée est petite et la part edge est grande ; voir la première grandir, c'est savoir que la migration est réelle.

<details>
<summary><strong>Si votre arborescence est différente</strong></summary>

Les zones sont des listes de globs dans `crux.config.json`. Faites-les correspondre à ce que vous avez :

```json
{
  "version": 1,
  "sim": "packages/billing/crux/sim.ts",
  "zones": {
    "spec": ["packages/billing/crux/laws/**", "packages/billing/crux/policy.ts", "packages/billing/crux/app.ts"],
    "pure": ["packages/billing/crux/logic/**"],
    "edge": ["packages/billing/src/**"]
  }
}
```

Les zones que vous ne listez pas gardent leurs valeurs par défaut. Lancez `npx crux zone <fichier>` pour vérifier où tombe un fichier.

</details>

<details id="apps">
<summary><strong>Plusieurs apps dans un projet</strong></summary>

Une app, c'est une clé et un état. Quand un projet en a plusieurs, chacune avec ses clés, et qu'elles partagent des types et des fonctions du domaine, listez-les sous `apps` au lieu de `sim` :

```json
{
  "version": 1,
  "apps": [
    { "name": "pipeline", "sim": "src/pipeline/sim.ts" },
    { "name": "access", "sim": "src/access/sim.ts" }
  ],
  "zones": {
    "spec": ["src/*/app.ts", "src/*/policy.ts", "src/*/laws/**"],
    "sim": ["src/*/sim.ts"],
    "pure": ["src/*/actions/**", "src/domain/**"]
  }
}
```

- `name` est le `name` de l'app que la simulation charge. Une configuration qui pointe vers la mauvaise simulation ne se charge pas.
- Chaque app tourne dans son propre bac à sable, avec les mêmes graines. Chaque app passe `loads`, `laws`, `pure`, `deterministic` et `not-vacuous`, et une porte qui échoue nomme l'app (ici une app `waitlist` ajoutée au projet de départ, avec un bug) :

  ```text
    FAIL laws           [waitlist] 74 of 150 runs broke a law. First: [waitlist-bounded] 3 buyers wait for 2 seats (seed 2, step 9)
  ```
- `coverage` et `score` sont jugés une fois, sur toutes les apps. Une instruction pure a été exécutée quand une app l'a exécutée, et un fichier qu'une seule app charge n'est pas « jamais chargé » pour les autres. Un défaut dans du code partagé est un seul défaut : détecté quand les lois d'une app le détectent.
- `crux pr` compare chaque app à l'app du même nom sur la base : le comportement, et qui peut faire quoi. La première différence nomme l'app :

  ```text
    - Le comportement change dans waitlist (graine 1, étape 1) : « user:sam leave b2 -> not_waiting » devient « user:sam leave b2 -> absent ».
  ```
- Les zones, les réglages, les portes, le bac à sable et `accept` sont ceux du projet : un fichier a une zone, quelle que soit l'app qui l'utilise.
- Les apps sont dans un seul langage. En Python, les simulations sont dans un même dossier, la racine des imports (`src/pipeline_sim.py`, `src/access_sim.py`). En Rust, une crate les exporte toutes : `crux::export!(crate::pipeline::sim::sim, crate::access::sim::sim);`.
- Chaque app coûte ses propres exécutions et ses propres défauts : deux apps prennent environ deux fois plus de temps, et `mutation.budgetMs` vaut pour chaque app.
- Les zones sont lues sur la base, comme toute règle : classez les fichiers d'une nouvelle app dans un changement, et listez l'app dans `apps` dans le suivant. Les deux changements vont à un humain.

Avec une seule app, rien ne change : `sim` seul, ou `apps` avec une entrée, donne la même vérification, le même rapport et les mêmes preuves. Une loi voit toujours un seul état : il n'y a pas de loi sur deux apps.

</details>

## Étape 4 — Lancer `crux pr` en CI, en lecture seule (une heure)

Copiez `.github/workflows/crux.yml` depuis le projet de départ de votre langage et retirez le job `merge` pour l'instant. Chaque PR reçoit alors un verdict et un rapport en artefact de build. Lisez-les à côté de vos relectures habituelles pendant une ou deux semaines, et voyez si vous êtes d'accord.

Deux détails de ce workflow comptent :

- Le job de vérification a `contents: read` et aucun secret.
- Crux est installé depuis le fichier de verrouillage de la branche de **base** (TypeScript) ou à une version fixée dans le fichier de workflow (Python, Rust), scripts d'installation désactivés : une PR ne peut pas remplacer son propre juge.
- En Rust, la compilation exécute les scripts de build et les macros de vos dépendances avant que le bac à sable ne démarre. C'est pourquoi `Cargo.toml`, `Cargo.lock` et `build.rs` sont des fichiers de contrôle : les modifier demande un humain.

<details>
<summary><strong>Quoi lancer, et quand</strong></summary>

- **À chaque PR : `crux pr`.** Une PR qui ne touche que la doc, le front ou des adapters ne coûte presque rien : la simulation n'est pas relancée. Pour les autres, le résultat de la base est calculé une fois par commit puis relu du cache ; en CI, conservez le dossier `CRUX_CACHE` entre les jobs, en ne restaurant que des caches écrits depuis la branche de base.
- **Si la mutation devient trop longue en PR : `crux pr --no-mutation`.** Le prix est précis : sans mutation, le score n'est pas mesuré sur cette PR, donc un affaiblissement des lois n'y est pas vu. Compensez par une exécution complète planifiée sur la branche principale.
- **De nuit ou chaque semaine, sur la branche principale : `crux check --seeds 1000`.** Mutation complète et beaucoup plus de graines qu'en PR. C'est là que sortent les séquences rares.
- Limiter la mutation aux fonctions modifiées n'existe pas encore.
- Le workflow de départ installe Crux hors du projet, dans `/tmp`, depuis la branche de base : c'est voulu, une PR ne doit pas pouvoir remplacer son juge. En local, installez-le en dépendance de développement du projet ; les deux dispositions sont testées à chaque publication.

</details>

## Étape 5 — Activer l'auto-merge (une heure)

1. Ajoutez des entrées `CODEOWNERS` pour les zones spec et control (le projet de départ contient un exemple).
2. Dans la protection de branche, exigez le contrôle `verify` et la relecture des code owners.
3. Remettez le job `merge`. Il ne tourne que lorsque le verdict est `auto`, dans un job séparé qui ne récupère jamais le changement.

À partir de là, un changement de code vérifié qui préserve le comportement fusionne sans que personne ne le lise, et tout le reste arrive avec un rapport d'une page.

## Ce qu'il faut dire à vos agents

Le projet de départ contient un `AGENTS.md`. Les trois phrases qui comptent :

- Lance `npx crux check` avant d'ouvrir une PR ; il doit être vert.
- `npx crux zone <fichier>` te dit ce qu'exige un changement sur un fichier.
- Ne modifie jamais un fichier spec pour faire passer un contrôle. Dis plutôt ce qui te gêne.
