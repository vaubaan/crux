# 4 · Référence

[Accueil](../../README.fr.md) · [1 Visite](./1-start.md) · [2 Adopter](./2-adopt.md) · [3 Concepts](./3-concepts.md) · **4 Référence** · [5 Confiance](./5-trust.md) · [English](../en/4-reference.md)

## Ligne de commande

| Commande | Ce qu'elle fait | Code de sortie |
|---|---|---|
| `crux init <dir> [--stack ts\|python\|rust]` | Crée le projet de départ dans le langage demandé (`ts` par défaut) | 0 |
| `crux check [dir] [--no-mutation] [--json] [--seeds <n>] [--steps <n>]` | Exécute les huit portes sur l'arbre courant | 0 vert, 1 sinon |
| `crux questions [dir]` | Liste les comportements qu'aucune loi ne couvre | 0 vert, 1 sinon |
| `crux pr [dir] --base <ref> [--out <dir>] [--lang en\|fr] [--no-mutation] [--json] [--full] [--no-cache]` | Calcule le verdict de l'arbre de travail par rapport à `<ref>` ; écrit `evidence.json` et `report.html` dans `crux-out/` | 0 sauf blocked |
| `crux zone <fichier...>` | Affiche la zone de chaque fichier et ce qu'exige un changement | 0 |

`crux pr` compare l'arbre de travail, fichiers non validés et non suivis compris, à la base commune de `<ref>` et `HEAD`. Dans GitHub Actions, il écrit aussi `verdict=<valeur>` dans les sorties de l'étape.

`crux pr` ne relance rien quand les fichiers modifiés sont tous dans les zones docs, edge ou hors zone : la simulation ne charge pas ces fichiers, le verdict découle donc des zones et du contrôle `contained` (`--full` force l'exécution complète). Le résultat du commit de base est mis en cache dans `CRUX_CACHE` (`~/.cache/crux` par défaut), par commit, configuration et version de l'outil ; `--no-cache` l'ignore. `--seeds` et `--steps` remplacent la taille de simulation de la configuration pour une exécution de `crux check`.

Les règles de `crux pr` viennent de la base. Un changement peut tout de même relever ces réglages dans son propre `crux.config.json` : `simulation.seeds`, `simulation.steps`, `mutation.seeds`, `mutation.budgetMs`, `gates.minScore`, `gates.minCoverage`. La plus grande valeur est retenue, pour la base comme pour la tête, et listée dans `strengthened`. Une valeur plus basse dans la tête est ignorée. `simulation.faultRate` vient toujours de la base : plus de pannes atteignent moins souvent les chemins ordinaires, ce n'est donc pas simplement plus fort.

`crux check --json` donne `coverage` sous la forme `{ ratio, uncovered }`, où `uncovered` liste les instructions pure jamais exécutées sous la forme `{ file, line }`, et `warnings`, les phrases affichées après les portes en lignes `warn`. Aujourd'hui, elles signalent une loi qui utilise du code de la zone pure ; elles ne font jamais échouer une porte.

| Le projet est en | La machine doit aussi avoir | Réglage |
|---|---|---|
| TypeScript | — | |
| Python | Python 3.10 ou plus récent, sous Linux ou macOS | `CRUX_PYTHON` désigne l'interpréteur (`python3` par défaut) |
| Rust | cargo et la cible `wasm32-unknown-unknown` | `CRUX_CACHE` désigne le cache de compilation (`~/.cache/crux` par défaut). Chaque projet est compilé à part ; avec cargo 1.91 ou plus récent, les dépendances sont compilées une seule fois pour tous les projets, avec un cargo plus ancien une fois par projet |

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
| `sim` | L'entrée de la simulation. Son extension choisit le langage : un module `.ts` dont l'export par défaut est `defineSim(...)`, un module `.py` avec une variable `sim`, ou un fichier `.rs` d'une crate qui appelle `crux::export!` | `src/sim.ts` |
| `apps` | À la place de `sim`, les [apps du projet](2-adopt.md#apps) : `[{ "name", "sim" }]`. `name` doit être le nom de l'app que sa simulation charge. Un seul langage pour toutes ; en Python, un seul dossier pour toutes les simulations. Donner `apps` et `sim` est une erreur | une app, `sim` |
| `zones.<zone>` | Globs (`*`, `**`, `?`). Une zone que vous listez remplace son défaut | voir ci-dessous |
| `simulation.seeds` / `steps` / `faultRate` | Exécutions, étapes par exécution, probabilité de panne par effet | 150 / 24 / 0,3 |
| `mutation.seeds` | Exécutions par défaut injecté | 40 |
| `mutation.budgetMs` | Limite de temps pour tous les défauts ; le reste est signalé comme non évalué | 60000 |
| `gates.minScore` / `minCoverage` | Planchers des portes score et couverture | 0,6 / 0,8 |
| `sandbox.allowPackages` | Paquets que le code vérifié peut importer (npm ou Python). En Rust, les dépendances sont celles de `Cargo.toml`, un fichier de contrôle | aucun |
| `accept` | Questions acceptées par une personne, par empreinte, avec la raison | aucune |

Zones par défaut, testées dans cet ordre :

| Zone | Globs |
|---|---|
| control | `.*`, `.*/**`, `**/AGENTS.md`, `**/CLAUDE.md`, `CODEOWNERS`, `crux.config.json`, manifestes et fichiers de verrouillage (`package.json`, `pyproject.toml`, `requirements*.txt`, `setup.py`, `Cargo.toml`, `Cargo.lock`...), `**/tsconfig*.json`, `**/build.rs`, `**/rust-toolchain*`, `Dockerfile*`, `Makefile`, `scripts/**` |
| spec | `src/laws/**`, `src/laws.*`, `src/policy.*`, `src/app.*`, `src/lib.rs`, `src/clouds/*/contract.*`, `src/clouds/mod.rs`, `src/clouds/*/mod.rs`, `src/platform/**` |
| sim | `src/sim.*`, `src/sim/**`, `src/clouds/*/fake.*`, `tests/**`, `**/*.test.ts`, `**/test_*.py` |
| edge | `src/clouds/*/adapter.*`, `src/surface/**`, `src/workers/**`, `src/main.*` |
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
| `contained` | Aucun fichier de la zone edge ou hors de toute zone n'importe un fichier pure ou sim. Son détail donne la part de lignes de code par zone |

Avec [plusieurs apps](2-adopt.md#apps), chaque app passe `loads`, `laws`, `pure`, `deterministic` et `not-vacuous`, et le détail commence par le nom de l'app entre crochets ; `coverage`, `score` et `contained` sont jugés une fois, pour le projet.

## API applicative

Tout s'importe depuis `@vaubaan/crux`. `@vaubaan/crux/runtime` porte la même API sans la simulation (`defineFake`, `defineSim`, `runSim`, `seededRng`, `BUILTIN_LAWS`, `checkStore`) et n'importe aucun module Node : utilisez-le dans le code empaqueté pour une fonction Edge, Deno ou un navigateur.

```ts
defineApp<S>({ name, tenant, init, actions, policy, personas, open?, clouds, fields?, laws, outside? })
defineAction<S>({ name, about, run: (state, input, ctx) => ({ state, outcome, effects?, log?, output? }) })   // output : toute donnée simple, types interface compris ; vérifiée au retour de l'action (not_json)
defineCloud({ name, about, ops, fields })          // fields: public | internal | pii | secret
defineLaw<S>({ id, statement, when: 'always' | 'settled', check: (world) => true | 'pourquoi non' })
defineFake<C>({ init, handle: (cloud, effect) => ({ cloud, result?, error?, events? }) })
defineSim({ app, fakes, scenarios: (world) => Candidate[], settle?: (world) => Candidate[], environment?: (world) => Change[] })
createRuntime(app, { adapters, store, log?, now?, timeoutMs?, timeouts? })   // production : { dispatch(command), query(command), recover() }; dispatch → { outcome, denied, output?, replies? }
// Store<S> : { transact(step) } où step(saved | undefined) renvoie { save?, value }, et saved vaut { state, outbox, seq }
checkStore(sim, (seed) => store, { seeds?, steps?, faultRate?, prepare? })   // tests : { states, issues: [{ seed, step, where, wrote, read }] }
// prepare({ seed, step, state, outside }) : attendu avant le transact qui écrit exactement `state`, sans autre écriture entre les deux
```

| Type | Champs |
|---|---|
| `Principal` | `kind` (`user`, `agent`, `webhook`, `system`, `anonymous`), `id`, `tenant?`, `roles?`, `scopes?`, `verified?`, `approved?`, `onBehalfOf?` |
| `Ctx` | `who`, `tenant`, `now` (horloge logique), `seq` (compteur de dispatch) |
| `Effect` | `cloud`, `op`, `input`, `key` (idempotence), `reply?` (action qui reçoit la réponse ; sans elle l'effet part sans retour et peut se perdre) |
| `EffectReply` | `key`, `status` (`ok`, `error`, `timeout`), `result` |
| `World` | `state`, `clouds`, `logs`, `now`, `last?`, `prev?` (l'état avant `last`), `history` (toutes les commandes de l'exécution, de la plus ancienne à la plus récente, `last` comprise : réponses, événements et commandes refusées aussi ; les entrées ne sont pas masquées) |
| `World.last`, chaque entrée de `World.history` | `action`, `input`, `who`, `tenant`, `outcome`, `denied`, `changed`, `output?` |
| `Candidate` | `action`, `input?`, `as` (un principal), `tenant?`, `label?` |
| `Change` | `label`, `part` (une clé de `outside`), `value` (sa nouvelle valeur, en JSON simple) |
| `outside` | Les clés de premier niveau de l'état qu'un autre flux possède, chacune avec une phrase qui dit qui. Aucune action ne peut les changer : `crux/outside-untouched` en simulation, `CruxError('outside_part_changed')` dans le runtime |

Les identifiants de loi commençant par `crux/` sont réservés.

<details>
<summary><strong>Python</strong> — <code>from crux import ...</code></summary>

```python
define_app(name=, tenant=, init=, actions=, policy=, personas=, open=, clouds=, fields=, laws=, outside=)
@action("ticket.reserve", "Reserve a seat")      # def reserve(state, input, ctx): return step(state, "reserved", effects=[...], output=...)
define_cloud(name=, about=, ops=, fields=)
@law("no-overselling", "We never hold more seats than the venue has.")   # def check(world): return True or "why not"
define_fake(init=, handle=)                      # handle(cloud, effect) -> {"cloud": ..., "result": ..., "error": ..., "events": [...]}
define_sim(app=, fakes=, scenarios=, settle=, environment=)    # le module sim l'expose sous le nom `sim` ; environment(world) renvoie des éléments change(label, part, value)
create_runtime(app, adapters, store=None, log=None, now=None)   # production: .dispatch(command), .query(command), .recover()
```

L'état, les principaux, les effets et les étapes sont des dicts et des listes ordinaires. `effect(cloud=, op=, key=, input=, reply=)`, `allow("pourquoi")` et `deny("pourquoi")` les construisent. Ajoutez `when="settled"` à `@law` pour une loi au repos. Une loi lit `world.state`, `world.last` (un dict), `world.history` (une liste de dicts) et `world.prev`, `None` avant le premier pas. L'exemple fait référence : [`examples/ticket-box-python`](../../examples/ticket-box-python).

</details>

<details>
<summary><strong>Rust</strong> — <code>use crux::...</code></summary>

```rust
App { name, tenant, init, actions, policy, personas, open, clouds, fields, laws, outside }   // outside : vec![(partie, "qui la possède")], vec![] s'il n'y en a pas
Action { name, about, run }        // fn run(state: S, input: Value, ctx: &Ctx) -> Step<S>
Step::new(state, "reserved").effects(vec![...]).output(json!({ ... }))
Effect::new("payments", "charge", key, json!({ ... })).reply("payment.settled")
Law { id, statement, when: When::Always | When::Settled, check }   // fn(&World<S>) -> Result<(), String>
Fake::new(init, handle)            // un modèle typé du fournisseur ; FakeReply::new(cloud).result(...) ou .error("pourquoi")
Sim { app, fakes, scenarios, settle, environment }   // environment : fn(&World<S>) -> Vec<Change>, |_| vec![] s'il n'y en a pas
Change::new("carol joins", "members", value)
crux::export!(crate::sim::sim);    // une fois, dans src/lib.rs ; plusieurs apps : crux::export!(crate::a::sim, crate::b::sim);
create_runtime(app, adapters, store, now)   // production: .dispatch(command), .query(command), .recover()
```

L'état est n'importe quel type `serde` ; `Cargo.toml` doit porter `crate-type = ["cdylib", "rlib"]`. Préférez `IndexMap` à `HashMap` pour un ordre de parcours stable. Une loi lit `world.prev` comme un `Option<S>` et `world.history` comme un `Vec<LastStep>`. L'exemple fait référence : [`examples/ticket-box-rust`](../../examples/ticket-box-rust).

</details>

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

Les défauts ne sont placés que dans les fonctions des fichiers de la zone pure. Les boucles portent un budget d'itérations : un défaut ne peut pas bloquer une exécution. Les familles sont les mêmes dans les trois langages, écrites dans chaque syntaxe (`==` et `!=`, `and` et `or`, `not`, `is`, `in` en Python ; `vec![]` en Rust). En Rust, un défaut qui ne compile pas est écarté.

## `evidence.json`

| Champ | Contenu |
|---|---|
| `schema` | `crux-evidence/1` |
| `project`, `base`, `app`, `ms` | Chemin du projet, référence et commit de base, résumé de l'application, durée |
| `verdict` | `auto`, `review`, `human` ou `blocked` |
| `floor` | Route la plus stricte exigée par les seules zones |
| `reasons` | Phrases en anglais et en français |
| `files` | Chemin, statut, zone et route de chaque fichier modifié |
| `gates` | Les portes avec leur détail |
| `behavior` | `identical`, `different` (avec la première étape divergente), `no-base`, ou `not-run` quand aucun fichier simulé n'a changé. Avec plusieurs apps, la première app dont le comportement change : `firstDifference.app` la nomme |
| `diffCoverage` | Lignes exécutables modifiées, combien ont été exécutées, et celles qui ne l'ont pas été |
| `score` | Valeurs pour la tête et la base ; `lost`, les défauts que les lois détectaient sur la base et ne détectent plus, sur du code toujours là, sous la forme `{ fingerprint, file, line, op, before, change }` |
| `coverage` | Taux `head` et `base` ; `uncovered.head` et `uncovered.base`, les instructions jamais exécutées ; `lost`, les instructions exécutées sur la base qui ne le sont plus, à leur ligne dans la tête |
| `strengthened` | Réglages relevés par le changement, avec les valeurs de la base et de la tête ; les deux côtés ont tourné avec |
| `questions` | Questions ouvertes avec leur exécution témoin |
| `newQuestions` | Questions absentes de la base, sous la forme `{ fingerprint, file, line, op, before, change }` : l'empreinte survit aux déplacements de lignes, `file` et `line` sont ceux de la tête, `before` est le texte source que le défaut remplace et `change` ce qu'il devient. L'exécution témoin est dans `questions`, sous la même empreinte |
| `warnings` | Ce qui mérite un regard dans la tête sans changer le verdict, comme dans `crux check --json` ; chacun est aussi une raison |
| `policy` | La matrice « qui peut faire quoi » et ses changements. Avec plusieurs apps, chaque changement porte `app`, et les matrices sont dans `apps` |
| `apps` | Seulement avec plusieurs apps : `{ name, behavior, matrix }` pour chaque app de la tête, comparée à l'app du même nom sur la base |
| `appsChanged` | Seulement quand le changement ajoute ou retire une app : `{ added, removed }`, par nom |
| `rulesFrom` | `base`, ou `head` quand la base n'a pas encore de configuration |
| `simulated`, `baseCached` | La simulation a-t-elle été relancée ; le résultat de la base vient-il du cache |
