# 4 · Référence

[Accueil](../../README.fr.md) · [1 Visite](./1-start.md) · [2 Adopter](./2-adopt.md) · [3 Concepts](./3-concepts.md) · **4 Référence** · [5 Confiance](./5-trust.md) · [English](../en/4-reference.md)

## Ligne de commande

| Commande | Ce qu'elle fait | Code de sortie |
|---|---|---|
| `crux2 init <dir>` | Crée le projet de départ | 0 |
| `crux2 check [dir] [--no-mutation] [--json]` | Exécute les sept portes sur l'arbre courant | 0 vert, 1 sinon |
| `crux2 questions [dir]` | Liste les comportements qu'aucune loi ne couvre | 0 vert, 1 sinon |
| `crux2 pr [dir] --base <ref> [--out <dir>] [--lang en\|fr] [--no-mutation] [--json]` | Calcule le verdict de l'arbre de travail par rapport à `<ref>` ; écrit `evidence.json` et `report.html` dans `crux-out/` | 0 sauf blocked |
| `crux2 zone <fichier...>` | Affiche la zone de chaque fichier et ce qu'exige un changement | 0 |

`crux2 pr` compare l'arbre de travail, fichiers non validés et non suivis compris, à la base commune de `<ref>` et `HEAD`. Dans GitHub Actions, il écrit aussi `verdict=<valeur>` dans les sorties de l'étape.

## `crux.config.json`

```json
{
  "version": 1,
  "sim": "src/sim.ts",
  "zones": { "pure": ["src/actions/**", "src/domain/**"] },
  "simulation": { "seeds": 150, "steps": 24, "faultRate": 0.3 },
  "mutation": { "seeds": 40, "budgetMs": 60000 },
  "gates": { "minScore": 0.6, "minCoverage": 0.8 },
  "sandbox": { "allowPackages": [] },
  "accept": [{ "mutant": "36caf295", "why": "La capacité initiale est une donnée, pas un comportement." }]
}
```

| Clé | Sens | Défaut |
|---|---|---|
| `sim` | Module dont l'export par défaut est `defineSim(...)` | `src/sim.ts` |
| `zones.<zone>` | Globs (`*`, `**`, `?`). Une zone que vous listez remplace son défaut | voir ci-dessous |
| `simulation.seeds` / `steps` / `faultRate` | Exécutions, étapes par exécution, probabilité de panne par effet | 150 / 24 / 0,3 |
| `mutation.seeds` | Exécutions par défaut injecté | 40 |
| `mutation.budgetMs` | Limite de temps pour tous les défauts ; le reste est signalé comme non évalué | 60000 |
| `gates.minScore` / `minCoverage` | Planchers des portes score et couverture | 0,6 / 0,8 |
| `sandbox.allowPackages` | Paquets npm que le code vérifié peut importer | aucun |
| `accept` | Questions acceptées par une personne, par empreinte, avec la raison | aucune |

Zones par défaut, testées dans cet ordre :

| Zone | Globs |
|---|---|
| control | `.*`, `.*/**`, `**/AGENTS.md`, `**/CLAUDE.md`, `CODEOWNERS`, `crux.config.json`, `**/package.json`, fichiers de verrouillage, `**/tsconfig*.json`, `Dockerfile*`, `Makefile`, `scripts/**` |
| spec | `src/laws/**`, `src/policy.ts`, `src/app.ts`, `src/clouds/*/contract.ts`, `src/platform/**` |
| sim | `src/sim.ts`, `src/sim/**`, `src/clouds/*/fake.ts`, `tests/**`, `**/*.test.ts` |
| edge | `src/clouds/*/adapter.ts`, `src/surface/**`, `src/workers/**`, `src/main.ts` |
| pure | `src/actions/**`, `src/domain/**` |
| docs | `docs/**`, `**/*.md`, `LICENSE` |

## Les portes

| Porte | Passe quand |
|---|---|
| `loads` | La simulation se charge dans le bac à sable, sans import refusé |
| `laws` | Aucune loi, intégrée ou vôtre, n'est violée dans aucune exécution |
| `pure` | Aucun fil-piège ne s'est déclenché (horloge, aléa, timers, réseau, console) |
| `deterministic` | Rejouer des graines donne les mêmes exécutions |
| `not-vacuous` | Il y a au moins une loi, chaque loi a été évaluée, chaque action a réussi au moins une fois |
| `coverage` | La part d'instructions pure exécutées atteint `minCoverage` |
| `score` | Le score de contrainte atteint `minScore` |

## API applicative

Tout s'importe depuis `@vaubaan/crux-v2`.

```ts
defineApp<S>({ name, tenant, init, actions, policy, personas, open?, clouds, fields?, laws })
defineAction<S>({ name, about, run: (state, input, ctx) => ({ state, outcome, effects?, log? }) })
defineCloud({ name, about, ops, fields })          // fields: public | internal | pii | secret
defineLaw<S>({ id, statement, when: 'always' | 'settled', check: (world) => true | 'pourquoi non' })
defineFake<C>({ init, handle: (cloud, effect) => ({ cloud, result?, events? }) })
defineSim({ app, fakes, scenarios: (world) => Candidate[], settle?: (world) => Candidate[] })
createRuntime(app, { adapters, store, log?, now?, timeoutMs? })   // production
```

| Type | Champs |
|---|---|
| `Principal` | `kind` (`user`, `agent`, `webhook`, `system`, `anonymous`), `id`, `tenant?`, `roles?`, `scopes?`, `verified?`, `approved?` |
| `Ctx` | `who`, `tenant`, `now` (horloge logique), `seq` (compteur de dispatch) |
| `Effect` | `cloud`, `op`, `input`, `key` (idempotence), `reply?` (action qui reçoit la réponse) |
| `EffectReply` | `key`, `status` (`ok`, `error`, `timeout`), `result` |
| `World` | `state`, `clouds`, `logs`, `now`, `last?` |
| `World.last` | `action`, `input`, `who`, `tenant`, `outcome`, `denied`, `changed` |
| `Candidate` | `action`, `input?`, `as` (un principal), `tenant?`, `label?` |

Les identifiants de loi commençant par `crux/` sont réservés.

## Défauts injectés

| Famille | Exemple |
|---|---|
| boundary | `<` devient `<=` |
| negated | `===` devient `!==`, `<` devient `>=` |
| guard | la condition d'un `if` ou d'un `? :` est forcée à vrai, puis à faux |
| logic | `&&` devient `\|\|` |
| negation-removed | `!x` devient `x` |
| arithmetic | `+` devient `-`, `*` devient `/` |
| constant | `0` devient `1`, `n` devient `n + 1` |
| boolean-flipped | `true` devient `false` |
| list-emptied | `[a, b]` devient `[]` |
| statement-removed | un appel, une affectation ou un `delete` est sauté |

Les défauts ne sont placés que dans les fonctions des fichiers de la zone pure. Les boucles portent un budget d'itérations : un défaut ne peut pas bloquer une exécution.

## `evidence.json`

| Champ | Contenu |
|---|---|
| `schema` | `crux-evidence/1` |
| `project`, `base`, `app`, `ms` | Chemin du projet, référence et commit de base, résumé de l'application, durée |
| `verdict` | `auto`, `review`, `human` ou `blocked` |
| `floor` | Route la plus stricte exigée par les seules zones |
| `reasons` | Phrases en anglais et en français |
| `files` | Chemin, statut, zone et route de chaque fichier modifié |
| `gates` | Les sept portes avec leur détail |
| `behavior` | `identical`, `different` (avec la première étape divergente) ou `no-base` |
| `diffCoverage` | Lignes exécutables modifiées, combien ont été exécutées, et celles qui ne l'ont pas été |
| `score`, `coverage` | Valeurs pour la tête et la base |
| `questions`, `newQuestions` | Questions ouvertes avec leur exécution témoin ; empreintes absentes de la base |
| `policy` | La matrice « qui peut faire quoi » et ses changements |
| `rulesFrom` | `base`, ou `head` quand la base n'a pas encore de configuration |
