# 5 · Modèle de confiance et limites

[Accueil](../../README.fr.md) · [1 Visite](./1-start.md) · [2 Adopter](./2-adopt.md) · [3 Concepts](./3-concepts.md) · [4 Référence](./4-reference.md) · **5 Confiance** · [English](../en/5-trust.md)

Un outil qui décide de ce que personne ne lit doit être clair sur ce qu'il sait. Cette page sépare trois choses : ce qui est imposé, ce qui est mesuré, et ce qui n'est pas couvert.

## Imposé : vrai par construction

| Propriété | Comment |
|---|---|
| Le code vérifié n'a ni réseau, ni horloge, ni aléa, ni timers, ni environnement, ni écriture de fichiers, ni processus enfants | Il tourne dans un processus enfant avec le modèle de permissions de Node, un environnement vide, des globales remplacées et un résolveur de modules qui refuse les modules intégrés |
| Le code vérifié ne peut importer ni adapters, ni paquets non déclarés, ni fichiers hors du projet | Les imports sont résolus par zone dans le bac à sable |
| Un changement ne peut pas reclasser ses propres fichiers | La carte des zones est lue sur le commit de base |
| Un changement ne peut pas se fusionner lui-même | Le job de vérification est en lecture seule ; la fusion a lieu dans un job séparé qui ne récupère jamais le changement |
| Sortir un fichier d'un dossier protégé se voit | La détection des renommages est désactivée : un déplacement est une suppression plus un ajout |
| Les appelants anonymes, d'un autre locataire ou par webhook non vérifié sont refusés | Le noyau les refuse avant que la politique ne s'exécute |
| Les logs ne portent pas de champs non classés ou sensibles | Masquage profond dans le noyau, fermé par défaut |
| On ne fabrique pas un rapport en l'imprimant | Les rapports sont marqués d'une valeur aléatoire connue du seul orchestrateur |

Chaque ligne que l'outil impose lui-même a un test ; la séparation de la fusion est une propriété du workflow de CI. `tests/sandbox.test.ts` est une suite de contournements, dont la plupart passaient inaperçus du linter v1.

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
- **La concurrence dans un même processus.** Le noyau a un seul écrivain. Faire tourner plusieurs écrivains sur un même état sort du modèle.

## Risques résiduels

**Altération depuis l'intérieur du bac à sable.** Le code vérifié partage un processus avec le moteur de simulation. Il ne peut atteindre ni le réseau, ni le disque, ni aucun identifiant, mais un code écrit pour tromper pourrait modifier des objets JavaScript partagés afin que le moteur rapporte de faux résultats. Les raccourcis opportunistes, ceux que produisent des agents sous pression, sont couverts ; une attaque délibérée du moteur depuis l'intérieur ne l'est pas. Un tel code devrait se trouver dans le diff, en zone pure. Juger les lois dans un second processus est le correctif prévu.

**Réseau.** Le modèle de permissions de Node sert ici pour les fichiers et les processus. L'accès réseau est retiré séparément, en refusant les modules qui ouvrent des sockets et en remplaçant les fonctions globales qui le font.

**Les opérateurs sont en nombre fini.** Un score de 100 % signifie que chaque défaut que cet outil sait injecter a été détecté, pas que le code est correct.

## Comment la v2 répond à la revue de la v1

| Constat sur la v1 | En v2 |
|---|---|
| L'auto-merge couvrait des adapters et du code de surface que le diff n'exerçait jamais | Seuls les fichiers pure et docs peuvent prendre la voie automatique |
| Diff comportemental limité à une profondeur de 3 et à 80 états | Rejeu différentiel sur chaque exécution, plus couverture des lignes modifiées |
| Le linter TypeScript était contourné par une vingtaine de réécritures triviales | Plus de linter. Les mêmes réécritures sont dans la suite de tests et échouent dans le bac à sable |
| La simulation passait avec une loi jamais évaluée, avec zéro graine, ou sur la démo embarquée | Le « calme » appartient au moteur ; porte `not-vacuous` ; aucun repli ; valeurs de configuration strictement positives |
| Une PR de fonctionnalité pouvait modifier instructions d'agents et hooks | Les fichiers cachés et les instructions d'agents sont des fichiers control |
| Un fichier de loi pouvait être sorti de son dossier sans bruit | Les renommages sont désactivés |
| « 4/4 attaques bloquées » comptait les attaquants, pas les refus | Les attaquants intégrés figurent dans la matrice de permissions avec la décision réelle |
| Le masquage ne regardait que les clés de premier niveau | Profond, fermé par défaut, avec nettoyage du texte libre |
| Le type de PR était déclaré dans le titre | Calculé depuis le diff |
| Le vérificateur importait le changement dans le processus qui détient le jeton de fusion | Bac à sable, et job de fusion séparé |
| Aucun chemin vers la production | `createRuntime`, testé |
| Des concepts métier dans le noyau | Le noyau ne connaît que principals, locataires et niveaux de sensibilité |
| La CLI empaquetée plantait au démarrage | Le paquet empaqueté est installé et exercé de bout en bout |
| Trois implémentations écrites à la main qui divergent | Une seule implémentation |
