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

Donnez à l'agent les lois et cette consigne : *rends `npx crux2 check` vert sans rien modifier dans la zone spec*. La boucle est rapide, quelques secondes par exécution sur l'exemple, donc l'agent peut itérer seul.

Trois choses remontent généralement pendant cette étape :

1. **Les réponses perdues.** Le moteur fait disparaître des réponses de fournisseurs. Un code sans chemin de relance viole aussitôt les lois `settled`.
2. **Les entrées cachées.** Un `Date.now()` ou une lecture d'environnement est signalé avec fichier et ligne. Remplacez-le par `ctx.now`, ou passez la valeur dans l'entrée de l'action.
3. **Les questions.** `npx crux2 questions` liste les comportements qu'aucune loi ne couvre. Apportez-les à la personne qui a écrit les lois.

Votre code existant appelle le nouveau flux par le runtime de production :

```ts
import { createRuntime } from '@vaubaan/crux-v2';
const runtime = createRuntime(app, { adapters, store });
await runtime.dispatch({ action: 'ticket.reserve', input, who });
```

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

Les zones que vous ne listez pas gardent leurs valeurs par défaut. Lancez `npx crux2 zone <fichier>` pour vérifier où tombe un fichier.

</details>

## Étape 4 — Lancer `crux2 pr` en CI, en lecture seule (une heure)

Copiez `.github/workflows/crux.yml` depuis le projet de départ et retirez le job `merge` pour l'instant. Chaque PR reçoit alors un verdict et un rapport en artefact de build. Lisez-les à côté de vos relectures habituelles pendant une ou deux semaines, et voyez si vous êtes d'accord.

Deux détails de ce workflow comptent :

- Le job de vérification a `contents: read` et aucun secret.
- Crux est installé depuis le fichier de verrouillage de la branche de **base**, scripts d'installation désactivés : une PR ne peut pas remplacer son propre juge.

## Étape 5 — Activer l'auto-merge (une heure)

1. Ajoutez des entrées `CODEOWNERS` pour les zones spec et control (le projet de départ contient un exemple).
2. Dans la protection de branche, exigez le contrôle `verify` et la relecture des code owners.
3. Remettez le job `merge`. Il ne tourne que lorsque le verdict est `auto`, dans un job séparé qui ne récupère jamais le changement.

À partir de là, un changement de code vérifié qui préserve le comportement fusionne sans que personne ne le lise, et tout le reste arrive avec un rapport d'une page.

## Ce qu'il faut dire à vos agents

Le projet de départ contient un `AGENTS.md`. Les trois phrases qui comptent :

- Lance `npx crux2 check` avant d'ouvrir une PR ; il doit être vert.
- `npx crux2 zone <fichier>` te dit ce qu'exige un changement sur un fichier.
- Ne modifie jamais un fichier spec pour faire passer un contrôle. Dis plutôt ce qui te gêne.

## Vous venez de Crux v1

| v1 | v2 |
|---|---|
| `syncs/` | `actions/` |
| `domain/policies.ts` | `policy.ts` |
| `harness.ts` avec `generateActions`, `isSettled`, gestion des pannes | `sim.ts` avec `scenarios` et `settle`. Les pannes et le « calme » appartiennent au moteur. |
| Préfixes de titre `[LAW]`, `[IMPL]`, `[REFACTOR]` | Aucun. Le verdict est calculé depuis le diff. |
| `crux lint` (`ARCH-001..012`) | Remplacé par le bac à sable. Il n'y a plus de linter. |
| `crux verify`, `crux diff`, `crux pr-check`, `crux board` | `crux2 check` et `crux2 pr` |
| État avec `Map`, `Date`, instances de classe | JSON simple uniquement |
| Effets exécutés par votre `executeEffect` | Les effets sont des données ; les réponses reviennent comme actions |
| Portages Python et Rust | Non disponibles |
