/** Self-contained HTML report for one change. One page, no external resource. */
import type { Evidence, Verdict } from './pr.js';
import type { MutantReport } from './protocol.js';

export type Lang = 'en' | 'fr';

const TEXT = {
  en: {
    title: 'Crux report',
    verdict: { auto: 'Merge automatically', review: 'Needs a review', human: 'Needs a human decision', blocked: 'Blocked' } as Record<Verdict, string>,
    verdictHelp: {
      auto: 'Only verified code changed, behavior is identical, every changed line ran.',
      review: 'The change is plausible but alters behavior or touches code the simulation cannot see.',
      human: 'The change touches rules, permissions, contracts or the pipeline itself.',
      blocked: 'A gate failed. Fix it before anyone spends time reviewing.',
    } as Record<Verdict, string>,
    why: 'Why',
    numbers: 'Evidence',
    score: 'Constraint score',
    scoreHelp: 'share of injected defects that a law caught',
    coverage: 'Simulation coverage',
    coverageHelp: 'share of verified code that actually ran',
    behavior: 'Behavior vs base',
    behaviorValue: { identical: 'identical', different: 'changed', 'no-base': 'no base', 'not-run': 'not run' },
    diffCoverage: 'Changed lines that ran',
    base: 'base',
    questions: 'Questions for you',
    questionsHelp: 'Each card is a defect we injected that changed behavior while every law stayed green. Either it is acceptable (accept it in crux.config.json) or a law is missing.',
    noQuestions: 'No open question: every behavior-changing defect was caught by a law.',
    isNew: 'new',
    ifWe: 'If',
    then: 'then, in run',
    step: 'step',
    insteadOf: 'instead of',
    noLaw: 'and no law objects.',
    accept: 'to accept',
    files: 'Changed files',
    file: 'File',
    zone: 'Zone',
    needs: 'Needs',
    route: { auto: 'machine only', review: 'review', human: 'human' },
    gates: 'Gates',
    matrix: 'Who may do what',
    matrixHelp: 'Names starting with ! are built-in attackers. Highlighted cells changed in this change.',
    allow: 'allow',
    rules: 'Rules read from',
  },
  fr: {
    title: 'Rapport Crux',
    verdict: { auto: 'Fusion automatique', review: 'Relecture nécessaire', human: 'Décision humaine nécessaire', blocked: 'Bloqué' } as Record<Verdict, string>,
    verdictHelp: {
      auto: 'Seul du code vérifié change, le comportement est identique, chaque ligne modifiée a été exécutée.',
      review: 'Le changement est plausible mais modifie le comportement ou touche du code que la simulation ne voit pas.',
      human: 'Le changement touche aux règles, aux permissions, aux contrats ou à la chaîne elle-même.',
      blocked: 'Une porte échoue. À corriger avant que quiconque passe du temps à relire.',
    } as Record<Verdict, string>,
    why: 'Pourquoi',
    numbers: 'Preuves',
    score: 'Score de contrainte',
    scoreHelp: 'part des défauts injectés détectés par une loi',
    coverage: 'Couverture de simulation',
    coverageHelp: 'part du code vérifié réellement exécutée',
    behavior: 'Comportement vs base',
    behaviorValue: { identical: 'identique', different: 'modifié', 'no-base': 'pas de base', 'not-run': 'non relancée' },
    diffCoverage: 'Lignes modifiées exécutées',
    base: 'base',
    questions: 'Questions pour vous',
    questionsHelp: "Chaque carte est un défaut injecté qui change le comportement alors que toutes les lois restent vertes. Soit c'est acceptable (acceptez-le dans crux.config.json), soit il manque une loi.",
    noQuestions: 'Aucune question ouverte : chaque défaut qui change le comportement est détecté par une loi.',
    isNew: 'nouveau',
    ifWe: 'Si',
    then: "alors, dans l'exécution",
    step: 'étape',
    insteadOf: 'au lieu de',
    noLaw: "et aucune loi ne s'y oppose.",
    accept: 'pour accepter',
    files: 'Fichiers modifiés',
    file: 'Fichier',
    zone: 'Zone',
    needs: 'Exige',
    route: { auto: 'machine seule', review: 'relecture', human: 'humain' },
    gates: 'Portes',
    matrix: 'Qui peut faire quoi',
    matrixHelp: 'Les noms commençant par ! sont les attaquants intégrés. Les cellules surlignées changent dans cette modification.',
    allow: 'autorisé',
    rules: 'Règles lues depuis',
  },
} as const;

const esc = (value: unknown): string =>
  String(value).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
const pct = (value: number | null): string => (value === null ? '–' : `${Math.round(value * 100)}%`);

const CSS = `
:root{--bg:#f7f7f5;--card:#fff;--ink:#1c1d1f;--soft:#5d6068;--line:#e3e3df;--auto:#177245;--review:#a45b00;--human:#7a3bbf;--blocked:#b3261e;--hl:#fff3c4}
@media(prefers-color-scheme:dark){:root{--bg:#141517;--card:#1d1f22;--ink:#ececec;--soft:#a0a4ad;--line:#303338;--auto:#4cc38a;--review:#f0a94a;--human:#b693f5;--blocked:#ff8a80;--hl:#4a3f12}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:960px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:15px;font-weight:600;color:var(--soft);margin:0 0 12px;letter-spacing:.02em}
h2{font-size:17px;margin:36px 0 10px}h3{font-size:15px;margin:18px 0 8px}
p{margin:6px 0}.soft{color:var(--soft)}
.verdict{border-left:6px solid var(--v);background:var(--card);border-radius:8px;padding:18px 22px}
.verdict b{display:block;font-size:26px;color:var(--v);line-height:1.2}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:14px 16px}
.num{font-size:26px;font-weight:650;line-height:1.2}
ul{margin:6px 0;padding-left:20px}li{margin:4px 0}
code,pre{font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
pre{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:8px 10px;overflow-x:auto;margin:8px 0;white-space:pre-wrap}
table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:8px;font-size:14px}
th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-weight:600;color:var(--soft)}tr:last-child td{border-bottom:0}
.tag{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:600;border:1px solid currentColor}
.auto{color:var(--auto)}.review{color:var(--review)}.human{color:var(--human)}.blocked{color:var(--blocked)}
.ok{color:var(--auto)}.ko{color:var(--blocked)}
.changed{background:var(--hl)}.scroll{overflow-x:auto}
.q{margin:10px 0}.q .where{font-weight:600}
`;

function question(mutant: MutantReport, isNew: boolean, t: (typeof TEXT)[Lang]): string {
  const w = mutant.witness;
  const differences = (w?.differences ?? []).map((line) => `<li><code>${esc(line)}</code></li>`).join('');
  return `<div class="card q">
<div class="where">${esc(mutant.file)}:${mutant.line} ${isNew ? `<span class="tag review">${t.isNew}</span>` : ''}</div>
<pre>${esc(mutant.before)}</pre>
<p>${t.ifWe} <b>${esc(mutant.change.replace(/`/g, ''))}</b>${w ? `, ${t.then} ${w.seed}, ${t.step} ${w.step}:` : ''}</p>
${w ? `<pre>${esc(w.mutated)}\n${t.insteadOf}\n${esc(w.original)}</pre>` : ''}
${differences ? `<ul>${differences}</ul>` : ''}
<p class="soft">${t.noLaw} <code>${esc(mutant.fingerprint)}</code> ${t.accept}</p>
</div>`;
}

export function renderReport(evidence: Evidence, lang: Lang = 'en'): string {
  const t = TEXT[lang];
  const v = evidence.verdict;
  const reasons = evidence.reasons.map((reason) => `<li>${esc(reason[lang])}</li>`).join('');
  const newOnes = new Set(evidence.newQuestions.map((question) => question.fingerprint));
  const questions = evidence.questions.length
    ? evidence.questions.map((mutant) => question(mutant, newOnes.has(mutant.fingerprint), t)).join('')
    : `<p class="soft">${t.noQuestions}</p>`;
  const files = evidence.files
    .map((file) => `<tr><td><code>${esc(file.path)}</code></td><td>${esc(file.zone)}</td><td><span class="tag ${file.route}">${t.route[file.route]}</span></td></tr>`)
    .join('');
  const gates = evidence.gates
    .map((gate) => `<tr><td class="${gate.ok ? 'ok' : 'ko'}">${gate.ok ? '✓' : '✗'}</td><td><b>${esc(gate.id)}</b></td><td>${esc(gate.detail)}</td></tr>`)
    .join('');
  const changed = new Set(evidence.policy.changes.map((change) => `${change.app ?? ''}|${change.action}|${change.persona}`));
  const table = (matrix: Evidence['policy']['matrix'], app = ''): string =>
    matrix
      ? `<div class="scroll"><table><tr><th></th>${matrix.personas.map((p) => `<th>${esc(p)}</th>`).join('')}</tr>${matrix.actions
          .map(
            (action) =>
              `<tr><td><code>${esc(action)}</code></td>${matrix.personas
                .map((persona) => {
                  const cell = matrix.cells[action]?.[persona] ?? '';
                  const cls = [cell === 'allow' ? 'ok' : 'soft', changed.has(`${app}|${action}|${persona}`) ? 'changed' : ''].join(' ');
                  return `<td class="${cls}">${cell === 'allow' ? `✓ ${t.allow}` : esc(cell)}</td>`;
                })
                .join('')}</tr>`,
          )
          .join('')}</table></div>`
      : '';
  // Several apps: one matrix each, under the app's name.
  const matrixHtml = evidence.apps
    ? evidence.apps.map((app) => `<h3><code>${esc(app.name)}</code></h3>${table(app.matrix, app.name)}`).join('')
    : table(evidence.policy.matrix);
  const number = (label: string, value: string, help: string): string =>
    `<div class="card"><div class="soft">${label}</div><div class="num">${value}</div><div class="soft">${help}</div></div>`;
  const dc = evidence.diffCoverage;

  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title} — ${esc(evidence.project)}</title><style>${CSS}</style></head><body><main>
<h1>${t.title} · ${esc(evidence.project)} · ${t.base} ${esc(evidence.base.ref)} (${esc(evidence.base.commit)}) · ${t.rules} ${esc(evidence.rulesFrom)}</h1>
<div class="verdict" style="--v:var(--${v})"><b>${t.verdict[v]}</b>${t.verdictHelp[v]}</div>
<h2>${t.why}</h2><ul>${reasons}</ul>
<h2>${t.numbers}</h2><div class="grid">
${number(t.score, pct(evidence.score.head), `${t.scoreHelp} · ${t.base} ${pct(evidence.score.base)}`)}
${number(t.coverage, pct(evidence.coverage.head), `${t.coverageHelp} · ${t.base} ${pct(evidence.coverage.base)}`)}
${number(t.behavior, t.behaviorValue[evidence.behavior.status], evidence.behavior.firstDifference ? esc(`${evidence.behavior.firstDifference.app ? `${evidence.behavior.firstDifference.app}: ` : ''}${evidence.behavior.firstDifference.base} → ${evidence.behavior.firstDifference.head}`) : '&nbsp;')}
${number(t.diffCoverage, `${dc.covered}/${dc.lines}`, dc.uncovered[0] ? esc(`${dc.uncovered[0].file}:${dc.uncovered[0].line}`) : '&nbsp;')}
</div>
<h2>${t.questions} (${evidence.questions.length})</h2><p class="soft">${t.questionsHelp}</p>${questions}
<h2>${t.files} (${evidence.files.length})</h2><table><tr><th>${t.file}</th><th>${t.zone}</th><th>${t.needs}</th></tr>${files}</table>
<h2>${t.gates}</h2><table>${gates}</table>
<h2>${t.matrix}</h2><p class="soft">${t.matrixHelp}</p>${matrixHtml}
</main></body></html>`;
}
