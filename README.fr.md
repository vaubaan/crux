# Crux v2

[English](./README.md) · **Français**

> Une confiance mesurée dans le code écrit par des agents IA.

Quand les agents écrivent l'essentiel du code, deux choses cèdent : personne ne peut lire toutes les PR, et une CI verte ne veut plus dire grand-chose, puisque l'agent qui a écrit le code a aussi écrit les tests. Crux v2 répond à une seule question pour chaque changement — **qui doit regarder ceci, et pourquoi ?** — à partir de preuves qu'il produit lui-même.

![Chaque fichier a une zone. La zone décide qui regarde un changement.](./docs/assets/fr/01-zones.svg)

## Essayer en deux minutes

Il faut Node 22.15 ou plus récent. Le paquet n'est pas encore publié sur npm : construisez-le depuis ce dépôt (`npm install && npm run build && npm pack`) et installez le `.tgz` obtenu.

```bash
npm install --save-dev @vaubaan/crux
npx crux init shop && cd shop
npx crux check
```

```text
  ok   loads          6 actions, 9 laws, 2 clouds
  ok   laws           150 runs, 6057 steps, 306 injected faults, no law broken
  ok   pure           no clock, randomness, network, timer or console use
  ok   deterministic  replaying a seed gives the same run
  ok   not-vacuous    every law was evaluated and every action succeeded at least once
  ok   coverage       100% of pure statements ran (64/64), minimum 80%
  ok   score          constraint score 79%, minimum 60% (57 caught, 15 not caught, 4 without effect)
```

Faites ensuite un changement et demandez un verdict :

```bash
git init -q -b main && git add -A && git commit -qm base
# ...modifiez quelque chose dans src/actions/...
npx crux pr --base main --lang fr
```

```text
Verdict: AUTO   (base cbfca5f9c0cd, rules from base, 7805 ms)
  - Comportement identique à la base sur 150 exécutions, et chaque ligne modifiée a été exécutée.
  score 79% (base 79%) · coverage 100% · behavior identical · changed lines run 2/2
  report: crux-out/report.html
```

La [visite en dix minutes](./docs/fr/1-start.md) parcourt les quatre verdicts.

## Ce que vous obtenez

### 1. Un verdict pour chaque changement, avec ses raisons

Vous n'étiquetez pas les PR et personne ne décide à la main ce qui est « un simple refactor ». Crux lit le diff, exécute la base et le changement côte à côte, et vous dit lequel de quatre cas s'applique.

![Ce qui se passe quand vous lancez crux pr](./docs/assets/fr/02-pr-pipeline.svg)

### 2. Un chiffre qui dit si vos lois servent à quelque chose

Une simulation qui passe ne prouve pas grand-chose si les lois sont faibles. Crux injecte de petits défauts dans votre code et compte combien une loi en détecte. Chaque défaut qui change le comportement sans violer de loi devient une question concrète :

```text
[0011d28b] src/actions/erase.ts:10
    ticket.buyerId === input.buyerId
  If condition is forced to true:
    run 2, step 26: user:olivia erase b2 -> erased
    instead of: user:olivia erase b2 -> erased
    state.tickets.t1.buyerEmail: "alice@example.com" became absent
    state.tickets.t3.buyerEmail: "carol@example.com" became absent
    state.tickets.t4.buyerEmail: "alice@example.com" became absent
  No law objects. Add a law, or accept it in crux.config.json ("accept").
```

Effacer un acheteur a supprimé les e-mails de deux autres, et rien de ce que vous avez écrit ne l'interdit. C'est le genre de relecture où une personne est utile.

![Le score de contrainte](./docs/assets/fr/03-constraint-score.svg)

### 3. Du code vérifié qui ne peut pas sortir

Des règles comme « pas d'appel réseau dans la logique métier » ne sont pas vérifiées par reconnaissance de motifs. Le code tourne dans un processus sans réseau, sans horloge, sans environnement et sans accès en écriture, où les imports sont résolus par zone.

![On retire les capacités, on ne les surveille pas](./docs/assets/fr/05-sandbox.svg)

<details>
<summary><strong>Comment fonctionne la simulation</strong></summary>

Vos vraies actions et votre vraie politique tournent contre de petits modèles en mémoire de vos fournisseurs. Le moteur perd des requêtes, perd des réponses, les duplique et les désordonne. Une graine pilote chaque choix : un échec se rejoue à l'identique.

![Une étape simulée](./docs/assets/fr/04-simulation.svg)

</details>

<details>
<summary><strong>Ce que Crux v2 ne fait pas</strong></summary>

- **Il échantillonne, il ne prouve pas.** « Comportement identique » signifie identique sur les exécutions réalisées, chaque ligne modifiée étant couverte. C'est une preuve forte, pas une démonstration mathématique.
- **Il ne teste pas vos adapters.** Le code qui parle aux vrais services est toujours relu. Garder un faux cloud fidèle au vrai service reste votre travail.
- **Il ne couvre que TypeScript.** Les portages Python et Rust de la v1 ne sont pas repris.
- **Le bac à sable limite ce que le code peut atteindre, pas ce qu'il peut calculer.** Le code qui s'y trouve n'a aucun identifiant et ne peut pas sortir, mais il partage un processus avec le moteur de simulation. Voir le [modèle de confiance](./docs/fr/5-trust.md).

</details>

## Documentation

| Si vous voulez… | Lisez | Durée |
|---|---|---|
| Le voir fonctionner sur un exemple | [1 · Visite en dix minutes](./docs/fr/1-start.md) | 10 min |
| L'installer dans un dépôt existant | [2 · Adopter Crux](./docs/fr/2-adopt.md) | 15 min |
| Comprendre les idées | [3 · Concepts](./docs/fr/3-concepts.md) | 15 min |
| Retrouver un détail | [4 · Référence](./docs/fr/4-reference.md) | — |
| Savoir sur quoi compter | [5 · Modèle de confiance et limites](./docs/fr/5-trust.md) | 10 min |

## État

Version 4.0.0-alpha.0, un prototype. Elle remplace Crux v1 (la ligne 3.x, avec ses portages Python et Rust), qui reste dans l'historique git jusqu'au commit `4749a81`. Les schémas sont générés par `npm run docs:figures`. Les messages de la ligne de commande sont en anglais ; le rapport HTML et les raisons du verdict existent en français (`--lang fr`).
