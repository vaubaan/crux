# 3 · Concepts

[Accueil](../../README.fr.md) · [1 Visite](./1-start.md) · [2 Adopter](./2-adopt.md) · **3 Concepts** · [4 Référence](./4-reference.md) · [5 Confiance](./5-trust.md) · [English](../en/3-concepts.md)

Huit idées, chacune sur un écran. Ouvrez les tiroirs quand vous voulez le détail.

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
- **Une action peut rendre des données.** `output` revient à l'appelant et entre dans le comportement comparé : le changer sans raison se voit. Une lecture est une action qui ne change rien ; en production, `runtime.query` la fait passer par le même guard, n'écrit rien, et refuse une action qui modifierait l'état. Les lectures soumises à des droits restent ainsi dans le noyau.
- **Une lecture qui a besoin d'un fournisseur** est une commande ordinaire : l'action vérifie les droits et demande l'effet, l'action-réponse reçoit le résultat et le rend dans `output`. `dispatch` rend à l'appelant le dernier `output` de la chaîne, et la liste des réponses dans `replies`. L'appel au fournisseur reste ainsi dans la simulation, pannes comprises.
- **Le masquage est profond et fermé par défaut.** Une valeur n'est montrée que si sa clé classée la plus proche est `public` ou `internal`. Les clés non classées sont masquées. Les valeurs sensibles de l'entrée courante sont aussi retirées du texte libre.
- **Une politique ne peut pas assouplir les refus intégrés.** Une action n'est accessible entre locataires ou anonymement que si l'application la liste dans `open`, qui est un fichier spec.

</details>

## La simulation

![Une étape simulée](../assets/fr/04-simulation.svg)

<details>
<summary>Détails</summary>

- Une exécution, c'est une graine, un nombre d'étapes et un taux de pannes. À chaque étape, le moteur livre un message en vol ou choisit l'un de vos scénarios.
- **Votre code n'implémente jamais les pannes.** Le moteur perd des requêtes et des réponses, fait répondre des erreurs aux fournisseurs (statut `error`, comme un adapter qui lève une exception en production), duplique des réponses et des événements, et livre dans n'importe quel ordre. Les pannes ne touchent que les étapes aléatoires : pendant que le système se calme, chaque livraison réussit.
- **Un faux peut échouer exprès.** Il renvoie `error: 'pourquoi'` au lieu d'un résultat, et l'action de réponse reçoit le statut `error` avec ce texte. Modélisez un fournisseur en panne pour une clé donnée : le chemin où votre code abandonne est atteint à chaque exécution, pas par chance.
- **Le « calme » est décidé par le moteur** : plus rien en vol, et l'état ne change plus après vos tâches `settle`. Un système qui ne se calme jamais viole la loi intégrée `crux/settles`.
- Les lois `always` s'exécutent après chaque étape. Les lois `settled` s'exécutent chaque fois que le système se calme et à la fin de chaque exécution.
- **Les faits qu'un autre flux possède** se déclarent sous `outside` dans l'app, et ne changent que par l'`environment` de la sim : des changements candidats que le moteur tire avec les scénarios, en écartant ceux qui ne changeraient rien. Un changement d'environnement est une étape que les lois voient, pas une action : pas de politique, pas de panne, pas de mutant, et jamais pendant que le système se calme. Voir [Des faits qu'un autre flux possède encore](2-adopt.md#outside).
- Lois intégrées : `crux/no-crash`, `crux/no-leak` (une valeur sensible dans un log ou dans un champ non sensible d'un effet), `crux/settles`, `crux/pure`, `crux/outside-untouched` (une action a changé une partie que l'app déclare sous `outside`).

</details>

## Le score de contrainte

![Le score de contrainte](../assets/fr/03-constraint-score.svg)

<details>
<summary>Détails</summary>

- Les défauts sont compilés une seule fois dans le code, chacun derrière un interrupteur : en essayer des centaines ne demande aucune recompilation.
- Un défaut est **détecté** quand une loi est violée ou que le code plante. Il est **non détecté** quand la suite des résultats, effets, logs ou états diffère de l'exécution d'origine alors que toutes les lois tiennent. Il est **sans effet** quand rien d'observable ne diffère.
- Seul le code réellement exécuté est muté ; le reste apparaît comme un manque de couverture.
- **Une loi écrit sa propre vérification.** Une loi qui appelle une fonction de la zone pure change avec elle : un défaut dans cette fonction tord le code et la loi de la même façon, et passe inaperçu. `crux check` et `crux pr` le signalent (`law-uses-pure`) sans faire échouer de porte. Importer des types ne pose pas de problème : un type ne porte aucun défaut. En Python et en Rust, un nom en `CamelCase` est pris pour un type.
- Chaque question ouverte porte une empreinte qui survit aux déplacements de lignes. La lister sous `accept` dans `crux.config.json`, avec une raison, la retire du score.
- Le score est relatif. Sa valeur absolue dépend des opérateurs ; c'est son évolution entre deux commits que le verdict utilise.

</details>

## Les verdicts

![Ce qui se passe quand vous lancez crux pr](../assets/fr/02-pr-pipeline.svg)

<details>
<summary>Détails</summary>

Les zones des fichiers modifiés fixent un minimum. Les preuves le relèvent ensuite, sans jamais l'abaisser.

| Condition | Effet |
|---|---|
| Une porte échoue sur le changement | blocked |
| Les preuves s'affaiblissent, un fichier sim a changé, et le changement n'ajoute aucune action | blocked |
| Les preuves s'affaiblissent, un fichier sim a changé, et le changement ajoute une action | human : de nouvelles actions demandent de nouveaux scénarios et partagent le budget de pas |
| Les preuves s'affaiblissent dans les autres cas | human |
| La matrice « qui peut faire quoi » a changé | human |
| Du code vérifié change et le comportement diffère de la base | au moins review |
| Du code vérifié change et une ligne modifiée n'a jamais été exécutée | au moins review |
| Une question apparaît que la base n'avait pas | au moins review |
| Rien de ce qui précède, et seuls des fichiers pure ou docs ont changé | auto |

Les preuves s'affaiblissent quand, sur du code présent des deux côtés, une instruction exécutée sur la base ne l'est plus (`coverage.lost`), ou qu'un défaut détecté par les lois sur la base ne l'est plus (`score.lost`). Les raisons nomment les premiers et `evidence.json` les liste tous. Du code supprimé par le changement n'affaiblit rien, même quand son retrait fait baisser le score ou le taux de couverture : les taux restent dans les preuves, pour information.

Le « comportement » est la suite complète des résultats, effets, logs masqués, états de l'application et états des faux clouds, pour chaque exécution.

</details>

## Le bac à sable

![On retire les capacités, on ne les surveille pas](../assets/fr/05-sandbox.svg)

<details>
<summary>Détails</summary>

- Dans le bac à sable, un fichier pure peut importer des fichiers pure et spec ; un fichier spec, des fichiers spec et pure ; un fichier sim, des fichiers sim, pure et spec. Les fichiers edge, control, docs et unknown ne peuvent pas être chargés du tout.
- Les paquets doivent figurer dans `sandbox.allowPackages`. Les modules intégrés de Node ne sont jamais accessibles au code du projet ; en Python, une courte liste de modules standard l'est (`json`, `math`, `re`, `dataclasses`, `decimal`...), et le reste est refusé.
- Les fils-pièges signalent l'instruction en cours : `Date.now() reads the wall clock at src/actions/reserve.ts:16`.
- Après les exécutions, quelques graines sont rejouées. Un résultat différent signifie qu'un état est conservé ailleurs que dans l'état de l'application.

</details>

## Le confinement

![L'app est la seule porte](../assets/fr/08-contained.svg)

<details>
<summary>Détails</summary>

- Le bac à sable prouve des choses sur le code qu'il exécute. Le confinement pose la question inverse : le reste du code s'en sert-il ?
- Les fichiers de la zone edge, et ceux d'aucune zone, sont lus sans être exécutés. Si l'un d'eux importe un fichier pure ou sim, la porte `contained` échoue et nomme les deux fichiers. Importer des fichiers spec est attendu : c'est ainsi que le point d'entrée obtient l'app.
- En TypeScript, les imports de types seuls ne comptent pas. En Rust, les chemins écrits dans le code (`crate::actions::...`) comptent autant que les lignes `use`.
- La porte affiche aussi la part de lignes de code par zone. Aucun seuil ne s'y applique : elle est là pour être lue, et comparée d'un mois sur l'autre.
- Ce qu'elle ne voit pas : une logique réécrite dans un handler au lieu d'être importée, et les imports construits à partir de chaînes à l'exécution. Les fichiers edge sont toujours relus, et c'est cette relecture qui couvre ces cas.

</details>

## Les langages

![Un moteur, trois langages](../assets/fr/07-languages.svg)

<details>
<summary>Détails</summary>

- Le moteur, la mesure par mutation, la comparaison avec la base et le verdict n'existent qu'une fois. Une application répond à un petit jeu de requêtes en JSON : décris-toi, exécute cette commande, vérifie ces lois, fais traiter cet effet par ce faux cloud, liste les scénarios.
- Le noyau — guard, run, vet, mask — existe dans chaque langage, parce qu'il doit aussi tourner en production. Un test garde les trois noyaux alignés : les trois exemples ticket-box doivent produire les mêmes exécutions sur les mêmes graines.
- Chaque langage est instrumenté dans sa propre syntaxe : l'API du compilateur TypeScript, le module `ast` de Python, et `syn` pour Rust. Un défaut Rust qui ne passe pas le typage est désactivé et la compilation relancée.
- Les nombres traversent la frontière comme des nombres JSON. Gardez les montants en entiers, comme vous le feriez de toute façon.

</details>
