# 3 · Concepts

[Accueil](../../README.fr.md) · [1 Visite](./1-start.md) · [2 Adopter](./2-adopt.md) · **3 Concepts** · [4 Référence](./4-reference.md) · [5 Confiance](./5-trust.md) · [English](../en/3-concepts.md)

Six idées, chacune sur un écran. Ouvrez les tiroirs quand vous voulez le détail.

## Les zones

Chaque fichier est dans exactement une zone, et la zone dit ce qu'exige un changement.

![Zones](../assets/fr/01-zones.svg)

<details>
<summary>Détails</summary>

- Les zones sont des listes de globs dans `crux.config.json`. Elles sont testées dans un ordre fixe — control, spec, sim, edge, pure, docs — et la première correspondance gagne.
- Un fichier qui ne correspond à rien est `unknown` et exige un humain. Un nouveau type de fichier n'est donc jamais approuvé par accident.
- Les fichiers et dossiers cachés sont des fichiers control par défaut. Cela couvre la configuration de CI et les instructions d'agents comme `.claude/`.
- Pour juger un changement, la carte des zones vient du commit de base.

</details>

## Le noyau

Une application est un ensemble d'actions. Chaque action traverse les mêmes quatre étapes, en simulation comme en production :

| Étape | Ce qui se passe |
|---|---|
| garde | Refus intégrés (anonyme, autre locataire, webhook non vérifié), puis votre politique |
| exécution | L'action reçoit une copie privée de l'état et rend le nouvel état, un résultat et des effets |
| contrôle | Chaque effet doit nommer un cloud, une opération et des champs déclarés |
| masquage | Les logs sont masqués selon la sensibilité des champs avant de sortir |

<details>
<summary>Détails</summary>

- **L'état est du JSON simple.** Ni `Map`, ni `Date`, ni instance de classe. Il est ainsi comparable, sérialisable, et identique dans tous les environnements.
- **Les effets sont des données.** Une action n'appelle pas un fournisseur. Elle rend `{ cloud, op, input, key, reply }`. La simulation le confie à un faux cloud ; la production le confie à un adapter. La réponse revient plus tard sous la forme d'une autre action, nommée par `reply`.
- **Le masquage est profond et fermé par défaut.** Une valeur n'est montrée que si sa clé classée la plus proche est `public` ou `internal`. Les clés non classées sont masquées. Les valeurs sensibles de l'entrée courante sont aussi retirées du texte libre.
- **Une politique ne peut pas assouplir les refus intégrés.** Une action n'est accessible entre locataires ou anonymement que si l'application la liste dans `open`, qui est un fichier spec.

</details>

## La simulation

![Une étape simulée](../assets/fr/04-simulation.svg)

<details>
<summary>Détails</summary>

- Une exécution, c'est une graine, un nombre d'étapes et un taux de pannes. À chaque étape, le moteur livre un message en vol ou choisit l'un de vos scénarios.
- **Votre code n'implémente jamais les pannes.** Le moteur perd des requêtes et des réponses, duplique des réponses et des événements, et livre dans n'importe quel ordre.
- **Le « calme » est décidé par le moteur** : plus rien en vol, et l'état ne change plus après vos tâches `settle`. Un système qui ne se calme jamais viole la loi intégrée `crux/settles`.
- Les lois `always` s'exécutent après chaque étape. Les lois `settled` s'exécutent chaque fois que le système se calme et à la fin de chaque exécution.
- Lois intégrées : `crux/no-crash`, `crux/no-leak` (une valeur sensible dans un log ou dans un champ non sensible d'un effet), `crux/settles`, `crux/pure`.

</details>

## Le score de contrainte

![Le score de contrainte](../assets/fr/03-constraint-score.svg)

<details>
<summary>Détails</summary>

- Les défauts sont compilés une seule fois dans le code, chacun derrière un interrupteur : en essayer des centaines ne demande aucune recompilation.
- Un défaut est **détecté** quand une loi est violée ou que le code plante. Il est **non détecté** quand la suite des résultats, effets, logs ou états diffère de l'exécution d'origine alors que toutes les lois tiennent. Il est **sans effet** quand rien d'observable ne diffère.
- Seul le code réellement exécuté est muté ; le reste apparaît comme un manque de couverture.
- Chaque question ouverte porte une empreinte qui survit aux déplacements de lignes. La lister sous `accept` dans `crux.config.json`, avec une raison, la retire du score.
- Le score est relatif. Sa valeur absolue dépend des opérateurs ; c'est son évolution entre deux commits que le verdict utilise.

</details>

## Les verdicts

![Ce qui se passe quand vous lancez crux2 pr](../assets/fr/02-pr-pipeline.svg)

<details>
<summary>Détails</summary>

Les zones des fichiers modifiés fixent un minimum. Les preuves le relèvent ensuite, sans jamais l'abaisser.

| Condition | Effet |
|---|---|
| Une porte échoue sur le changement | blocked |
| Le score ou la couverture baissent et un fichier sim a changé | blocked |
| Le score ou la couverture baissent dans les autres cas | human |
| La matrice « qui peut faire quoi » a changé | human |
| Du code vérifié change et le comportement diffère de la base | au moins review |
| Du code vérifié change et une ligne modifiée n'a jamais été exécutée | au moins review |
| Une question apparaît que la base n'avait pas | au moins review |
| Rien de ce qui précède, et seuls des fichiers pure ou docs ont changé | auto |

Le « comportement » est la suite complète des résultats, effets, logs masqués, états de l'application et états des faux clouds, pour chaque exécution.

</details>

## Le bac à sable

![On retire les capacités, on ne les surveille pas](../assets/fr/05-sandbox.svg)

<details>
<summary>Détails</summary>

- Dans le bac à sable, un fichier pure peut importer des fichiers pure et spec ; un fichier spec, des fichiers spec et pure ; un fichier sim, des fichiers sim, pure et spec. Les fichiers edge, control, docs et unknown ne peuvent pas être chargés du tout.
- Les paquets doivent figurer dans `sandbox.allowPackages`. Les modules intégrés de Node ne sont jamais accessibles au code du projet.
- Les fils-pièges signalent l'instruction en cours : `Date.now() reads the wall clock at src/actions/reserve.ts:16`.
- Après les exécutions, quelques graines sont rejouées. Un résultat différent signifie qu'un état est conservé ailleurs que dans l'état de l'application.

</details>
