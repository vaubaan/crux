# 5 · Modèle de confiance et limites

[Accueil](../../README.fr.md) · [1 Visite](./1-start.md) · [2 Adopter](./2-adopt.md) · [3 Concepts](./3-concepts.md) · [4 Référence](./4-reference.md) · **5 Confiance** · [English](../en/5-trust.md)

Un outil qui décide de ce que personne ne lit doit être clair sur ce qu'il sait. Cette page sépare trois choses : ce qui est imposé, ce qui est mesuré, et ce qui n'est pas couvert.

## Imposé : vrai par construction

| Propriété | Comment |
|---|---|
| Le code vérifié n'a ni réseau, ni horloge, ni aléa, ni timers, ni environnement, ni écriture de fichiers, ni processus enfants | Il tourne dans un processus enfant à l'environnement vide. La façon dont le reste est retiré dépend du langage : voir le tableau ci-dessous |
| Le code vérifié ne peut importer ni adapters, ni paquets non déclarés, ni fichiers hors du projet | Les imports sont résolus par zone dans le bac à sable |
| Un changement ne peut pas reclasser ses propres fichiers | La carte des zones est lue sur le commit de base |
| Un changement ne peut pas se fusionner lui-même | Le job de vérification est en lecture seule ; la fusion a lieu dans un job séparé qui ne récupère jamais le changement |
| Sortir un fichier d'un dossier protégé se voit | La détection des renommages est désactivée : un déplacement est une suppression plus un ajout |
| Les appelants anonymes, d'un autre locataire ou par webhook non vérifié sont refusés | Le noyau les refuse avant que la politique ne s'exécute |
| Les logs ne portent pas de champs non classés ou sensibles | Masquage profond dans le noyau, fermé par défaut |
| On ne fabrique pas un rapport en l'imprimant | Les rapports sont marqués d'une valeur aléatoire connue du seul orchestrateur |
| Le code hors du conteneur n'appelle pas la logique directement | La porte `contained` lit les imports des fichiers edge et non classés |

Chaque ligne que l'outil impose lui-même a un test ; la séparation de la fusion est une propriété du workflow de CI. `tests/sandbox.test.ts` et `tests/polyglot.test.ts` sont des suites de contournements qu'un linter lisant la syntaxe laisserait passer.

### La même propriété, trois niveaux de solidité

| | Comment l'autorité ambiante est retirée | Solidité |
|---|---|---|
| Rust | Le code est compilé en un module WebAssembly, et un module qui importe quoi que ce soit n'est pas chargé. Il n'existe aucune fonction à appeler pour une horloge, un fichier ou une socket. `unsafe`, `println!`, `std::fs`, `std::time`, `std::net` et consorts sont aussi signalés avant la compilation, avec fichier et ligne | Structurelle |
| TypeScript | Le modèle de permissions de Node pour les fichiers et les processus, un hook d'import qui connaît la zone de chaque fichier et refuse les modules intégrés, des globales remplacées pour l'horloge, l'aléa, les timers, le réseau et la console | Forte contre les raccourcis ; voir les risques résiduels |
| Python | Un interpréteur séparé, lancé en mode isolé avec un environnement vide. Les imports sont filtrés par zone et par une liste de modules standard autorisés ; horloge, aléa, `print`, `open`, `eval` sont des fils-pièges ; un hook d'audit refuse sockets, processus, code natif et écritures de fichiers | Arrête les raccourcis. Pas une frontière de sécurité |

## Mesuré : des preuves, avec leur taille

| Affirmation | Sur quoi elle repose |
|---|---|
| « Aucune loi violée » | 150 exécutions de 24 étapes par défaut, avec pannes injectées |
| « Comportement identique à la base » | Les mêmes exécutions donnent la même suite de résultats, effets, logs et états, **et** chaque ligne modifiée a été exécutée |
| « Les lois contraignent le code » | La part des défauts injectés qu'une loi a détectés |

Ce sont des échantillons. Une différence qui n'apparaît qu'après une séquence que les scénarios ne produisent jamais n'est pas vue. La règle de couverture du diff réduit cet écart, puisqu'une ligne modifiée jamais exécutée bloque la voie automatique, mais ne le ferme pas. Augmentez `seeds` et `steps` quand l'enjeu le justifie.

## Non couvert

- **Les adapters et le reste du code edge.** La simulation ne les exécute pas. Ils sont toujours relus.
- **La fidélité des faux clouds.** Si un faux est plus tolérant que le vrai fournisseur, la simulation l'est aussi. Testez vos faux contre le bac à sable du fournisseur.
- **La qualité des lois que vous n'avez pas écrites.** Le score montre les trous des lois par rapport au code, pas les exigences auxquelles personne n'a pensé.
- **La concurrence.** Le noyau a un seul écrivain par état. Dans un même processus, le runtime met les commandes en file. Entre processus, l'exclusion est le travail du stockage : son `transact` doit verrouiller ce qu'il lit jusqu'à l'avoir écrit. Un stockage qui ne le fait pas sort du modèle, et la simulation ne vous le dira pas.

## Risques résiduels

**Altération depuis l'intérieur du bac à sable.** Le code vérifié partage un processus avec le moteur de simulation. Il ne peut atteindre ni le réseau, ni le disque, ni aucun identifiant, mais un code écrit pour tromper pourrait modifier des objets JavaScript partagés afin que le moteur rapporte de faux résultats. Les raccourcis opportunistes, ceux que produisent des agents sous pression, sont couverts ; une attaque délibérée du moteur depuis l'intérieur ne l'est pas. Un tel code devrait se trouver dans le diff, en zone pure. Juger les lois dans un second processus est le correctif prévu.

**Réseau.** Le modèle de permissions de Node sert ici pour les fichiers et les processus. L'accès réseau est retiré séparément, en refusant les modules qui ouvrent des sockets et en remplaçant les fonctions globales qui le font.

**Python.** Le bac à sable Python vit dans l'interpréteur qu'il restreint. Python est trop introspectif pour que cela tienne face à du code écrit pour s'échapper : voyez-le comme une garde contre les raccourcis que prennent les agents, et lancez `crux pr` pour les projets Python dans un job sans secrets, comme le fait le workflow de départ. Il utilise des tubes nommés et demande Linux ou macOS.

**Compilation Rust.** Compiler un projet Rust exécute les scripts de build et les macros procédurales de ses dépendances, sur la machine, avant qu'aucun bac à sable n'existe. Crux ne confine pas cette étape. Les manifestes et fichiers de verrouillage sont des fichiers de contrôle, et le workflow de départ compile dans un job sans secrets ni droit d'écriture. L'aléa demande une fonction hôte qui n'existe pas dans le module : il est impossible à obtenir plutôt que détecté.

**Le confinement se lit sur les imports.** La porte `contained` prouve qu'aucun handler n'importe la logique directement. Elle ne prouve pas qu'un handler appelle bien l'app, ni qu'il ne refait pas le travail à la main. La part de lignes par zone et la relecture des fichiers edge couvrent ce cas.

**Les opérateurs sont en nombre fini.** Un score de 100 % signifie que chaque défaut que cet outil sait injecter a été détecté, pas que le code est correct.
