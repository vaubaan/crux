# 1 · Visite en dix minutes

[Accueil](../../README.fr.md) · **1 Visite** · [2 Adopter](./2-adopt.md) · [3 Concepts](./3-concepts.md) · [4 Référence](./4-reference.md) · [5 Confiance](./5-trust.md) · [English](../en/1-start.md)

Vous allez créer une petite billetterie, regarder Crux la vérifier, répondre à l'une de ses questions et voir les quatre verdicts. Rien ici ne demande de compte ni de service réseau.

## Étape 1 — Créer le projet

```bash
npm install --save-dev @vaubaan/crux
npx crux init shop && cd shop
git init -q -b main && git add -A && git commit -qm base
```

Vous obtenez une application fonctionnelle d'environ 500 lignes :

| Dossier | Contenu | Zone |
|---|---|---|
| `src/laws/` | Neuf phrases qui doivent rester vraies, chacune avec un contrôle court | spec |
| `src/policy.ts` | Qui peut faire quoi | spec |
| `src/app.ts` | Le câblage, sur une page | spec |
| `src/actions/`, `src/domain/` | La logique : réserver, payer, rembourser, oublier un acheteur | pure |
| `src/clouds/*/contract.ts` | Ce qu'on peut envoyer à chaque fournisseur | spec |
| `src/clouds/*/fake.ts`, `src/sim.ts` | Les fournisseurs en mémoire et les scénarios | sim |
| `src/clouds/*/adapter.ts`, `src/main.ts` | Le vrai appel fournisseur et le câblage de production | edge |

Ouvrez d'abord `src/laws/tickets.ts`. C'est la partie destinée aux personnes.

<details>
<summary><strong>En Python ou en Rust</strong></summary>

Ajoutez `--stack python` ou `--stack rust` à `crux init`. Vous obtenez la même application, dans les mêmes dossiers : `src/laws/tickets.py`, `src/actions/reserve.py`, ou `src/laws.rs`, `src/actions/reserve.rs`. Toutes les commandes de ce tour sont les mêmes. Les chiffres diffèrent un peu, parce que chaque langage est instrumenté instruction par instruction dans sa propre syntaxe :

| | Couverture | Score de contrainte | Questions ouvertes |
|---|---|---|---|
| TypeScript | 100 % (64/64) | 82 % | 13 |
| Python | 98 % (56/57) | 87 % | 10 |
| Rust | 90 % (76/84) | 83 % | 11 |

Python demande `python3` dans le PATH. Rust demande cargo et la cible `wasm32-unknown-unknown` ; la première vérification compile le projet et dure plus longtemps.

</details>

## Étape 2 — Vérifier

```bash
npx crux check
```

```text
  ok   loads          6 actions, 10 laws, 2 clouds
  ok   laws           150 runs, 6064 steps, 299 injected faults, no law broken
  ok   pure           no clock, randomness, network, timer or console use
  ok   deterministic  replaying a seed gives the same run
  ok   not-vacuous    every law was evaluated and every action succeeded at least once
  ok   coverage       100% of pure statements ran (64/64), minimum 80%
  ok   score          constraint score 82%, minimum 60% (59 caught, 13 not caught, 4 without effect)
  ok   contained      no code outside the container reaches the logic directly; source lines: 36% verified, 58% rules and simulation, 6% edge, 0% outside every zone
```

Huit portes, chacune un oui ou un non. Les deux dernières sont les plus intéressantes : `score` dit si vos lois contraignent le code, et `contained` dit si le reste du code passe bien par lui.

## Étape 3 — Lire les questions

```bash
npx crux questions
```

Crux a cassé le code 76 fois. 59 fois, une loi l'a remarqué. 13 fois, le comportement a changé sans qu'aucune loi ne dise rien. Chacun de ces cas est affiché avec l'exécution exacte où il se produit :

```text
[c48616d7] src/actions/payment.ts:62
    [{ event: 'refund_started', ticketId: ticket.id }]
  If the list becomes empty:
    run 1, step 18: user:olivia refund t4 -> refund_started
    instead of: user:olivia refund t4 -> refund_started
    logs.1: {"event":"refund_started","ticketId":... became absent
  No law objects. Add a law, or accept it in crux.config.json ("accept").
```

En clair : si le code cessait de journaliser les remboursements, rien ne protesterait. Est-ce acceptable ? Pour un système de paiement, sans doute pas.

## Étape 4 — Répondre à une question par une loi

Ajoutez ceci à la liste dans `src/laws/tickets.ts` :

```ts
defineLaw<BoxOffice>({
  id: 'refunds-leave-a-trace',
  statement: 'Every refund we start is written to the log.',
  when: 'always',
  check: (world) => {
    const last = world.last;
    if (last?.outcome !== 'refund_started') return true;
    const logged = world.logs.some((r) => r.event === 'refund_started' && r.ticketId === last.input.ticketId);
    return logged || `refund of ${String(last.input.ticketId)} was not logged`;
  },
}),
```

```bash
npx crux pr --base main --lang fr
```

```text
Verdict: HUMAN   (base cbfca5f9c0cd, rules from base, 7933 ms)
  - 1 fichier(s) modifié(s) définissent lois, permissions, contrats ou câblage (zone spec) : un humain décide.
  score 83% (base 82%) · coverage 100% · behavior identical · changed lines run 0/0
```

Le score passe de 82 % à 83 %, et le verdict est **human** : une loi a changé, une personne l'approuve. Validez (`git commit -am "law: refunds leave a trace"`) et continuez.

<details>
<summary><strong>Certaines questions méritent « oui, c'est très bien ainsi »</strong></summary>

L'un des survivants est la capacité de la salle qui passe de 2 à 3. Aucune loi ne dit que la capacité vaut 2, et aucune ne devrait : c'est une valeur de départ. Acceptez-le une fois dans `crux.config.json`, avec la raison :

```json
"accept": [{ "mutant": "36caf295", "why": "La capacité initiale est une donnée, pas un comportement." }]
```

Les questions acceptées sortent du score et figurent à part dans le rapport. Le fichier de configuration est en zone control : accepter est donc aussi une décision humaine.

</details>

## Étape 5 — Voir les quatre verdicts

Essayez chaque changement, lancez `npx crux pr --base main --lang fr`, puis annulez avec `git checkout .`.

| Changement | Verdict | Pourquoi |
|---|---|---|
| Dans `src/actions/reserve.ts`, ranger `seatsTaken(office) >= office.capacity` dans une variable avant le `if` | **auto** | Même comportement sur 150 exécutions, chaque ligne modifiée exécutée |
| Dans le même fichier, renommer le résultat `'duplicate'` en `'already_reserved'` | **human** | Le comportement change, et une loi qui s'appuyait sur ce mot détecte moins |
| Dans `src/clouds/payments/adapter.ts`, remplacer `'POST'` par `'PUT'` | **review** | La simulation ne voit pas les adapters |
| Dans `src/actions/reserve.ts`, remplacer `>=` par `>` | **blocked** | La loi « nous ne tenons jamais plus de places que la salle n'en a » est violée |
| Dans `src/sim.ts`, retirer des personas des scénarios de remboursement | **blocked** | Des défauts que les lois détectaient sur la base ne le sont plus, et la simulation est modifiée dans le même changement |
| Ajouter `Date.now()` n'importe où dans `src/actions/` | **blocked** | `Date.now() reads the wall clock at src/actions/reserve.ts:16` |
| Créer `src/surface/http.ts` avec `import { reserve } from '../actions/reserve.js'` | **blocked** | `src/surface/http.ts imports src/actions/reserve.ts (pure)` : un handler doit passer par l'app |

Ouvrez `crux-out/report.html` après l'un d'eux. C'est la page qu'un relecteur lit à la place du diff.

## Étape 6 — Casser pour de vrai

Supprimez la tâche de relance : dans `src/sim.ts`, remplacez la ligne `settle` par `settle: () => []`. Lancez `npx crux check` :

```text
  FAIL laws           116 of 150 runs broke a law. First: [nothing-left-hanging] ticket t2 is still pending (seed 1, step 27)
```

Le moteur a fait répondre une erreur au fournisseur de paiement, rien n'a relancé, et un billet est resté en attente pour toujours. C'est un incident de production trouvé en quelques secondes, sans réseau.

## Et ensuite

- Pour l'utiliser sur votre code : [2 · Adopter Crux](./2-adopt.md)
- Pour comprendre pourquoi ça marche : [3 · Concepts](./3-concepts.md)
