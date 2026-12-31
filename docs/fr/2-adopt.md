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

1. **Les réponses perdues.** Le moteur fait disparaître des réponses de fournisseurs. Un code sans chemin de relance viole aussitôt les lois `settled`.
2. **Les entrées cachées.** Un `Date.now()` ou une lecture d'environnement est signalé avec fichier et ligne. Remplacez-le par `ctx.now`, ou passez la valeur dans l'entrée de l'action.
3. **Les questions.** `npx crux questions` liste les comportements qu'aucune loi ne couvre. Apportez-les à la personne qui a écrit les lois.

Votre code existant appelle le nouveau flux par le runtime de production, et seulement par lui :

```ts
import { createRuntime } from '@vaubaan/crux';
const runtime = createRuntime(app, { adapters, store });
await runtime.dispatch({ action: 'ticket.reserve', input, who });
```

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
- **`ctx.seq` continue** à partir du compteur enregistré, dans n'importe quel processus.
- **Plusieurs processus peuvent écrire**, à condition que la transaction du stockage soit exclusive (`for update` ci-dessus). L'appel à l'adapter a lieu hors de toute transaction : un fournisseur lent ne tient donc aucun verrou.
- **Délais.** Un adapter qui met plus de 10 secondes reçoit la réponse `timeout`. Réglez `timeoutMs`, ou `timeouts` par cloud pour un fournisseur lent par nature. En Python et en Rust, les adapters portent leurs propres délais.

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

## Étape 4 — Lancer `crux pr` en CI, en lecture seule (une heure)

Copiez `.github/workflows/crux.yml` depuis le projet de départ de votre langage et retirez le job `merge` pour l'instant. Chaque PR reçoit alors un verdict et un rapport en artefact de build. Lisez-les à côté de vos relectures habituelles pendant une ou deux semaines, et voyez si vous êtes d'accord.

Deux détails de ce workflow comptent :

- Le job de vérification a `contents: read` et aucun secret.
- Crux est installé depuis le fichier de verrouillage de la branche de **base** (TypeScript) ou à une version fixée dans le fichier de workflow (Python, Rust), scripts d'installation désactivés : une PR ne peut pas remplacer son propre juge.
- En Rust, la compilation exécute les scripts de build et les macros de vos dépendances avant que le bac à sable ne démarre. C'est pourquoi `Cargo.toml`, `Cargo.lock` et `build.rs` sont des fichiers de contrôle : les modifier demande un humain.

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
