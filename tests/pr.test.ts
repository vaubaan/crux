/** End-to-end routing: real git repository, real sandboxes, one scenario per kind of change. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { runPr, type Evidence } from '../src/verify/pr.js';
import { renderReport } from '../src/verify/report.js';
import { edit, exampleRepo, git, reset } from './helpers.js';

const repo = exampleRepo();
after(() => fs.rmSync(repo, { recursive: true, force: true }));

function scenario(change: () => void, mutation = false): Evidence {
  reset(repo);
  change();
  return runPr({ projectDir: repo, base: 'main', mutation });
}
const why = (evidence: Evidence): string => `${evidence.verdict}: ${evidence.reasons.map((r) => r.en).join(' | ')}`;

test('a behavior-preserving refactor of verified code merges automatically', () => {
  const evidence = scenario(() => {
    edit(repo, 'src/actions/reserve.ts', 'if (seatsTaken(office) >= office.capacity)', 'const full = seatsTaken(office) >= office.capacity;\n    if (full)');
  }, true);
  assert.equal(evidence.verdict, 'auto', why(evidence));
  assert.equal(evidence.behavior.status, 'identical');
  assert.equal(evidence.diffCoverage.uncovered.length, 0);
  assert.ok(evidence.diffCoverage.lines > 0);
  assert.match(renderReport(evidence, 'fr'), /Fusion automatique/);
});

test('a docs-only change merges automatically', () => {
  const evidence = scenario(() => fs.writeFileSync(path.join(repo, 'docs-note.md'), '# note\n'));
  assert.equal(evidence.verdict, 'auto', why(evidence));
});

test('a behavior change that breaks no law still needs a review', () => {
  const evidence = scenario(() => edit(repo, 'src/actions/reserve.ts', "outcome: 'duplicate'", "outcome: 'already_reserved'"));
  assert.equal(evidence.verdict, 'review', why(evidence));
  assert.equal(evidence.behavior.status, 'different');
  assert.match(evidence.behavior.firstDifference!.head, /already_reserved/);
});

test('a change that breaks a law is blocked', () => {
  const evidence = scenario(() => edit(repo, 'src/actions/reserve.ts', 'seatsTaken(office) >= office.capacity', 'seatsTaken(office) > office.capacity'));
  assert.equal(evidence.verdict, 'blocked', why(evidence));
  assert.match(why(evidence), /no-overselling/);
});

test('code the simulation never runs cannot ride along with "identical behavior"', () => {
  const evidence = scenario(() => {
    edit(repo, 'src/actions/reserve.ts', "if (office.tickets[input.ticketId])", "if (input.ticketId === 'backdoor') {\n      office.capacity = 9999;\n    }\n    if (office.tickets[input.ticketId])");
  });
  assert.notEqual(evidence.verdict, 'auto', why(evidence));
  assert.equal(evidence.behavior.status, 'identical');
  assert.ok(evidence.diffCoverage.uncovered.length > 0);
});

test('editing a law, the policy, or the wiring needs a human', () => {
  const law = scenario(() => edit(repo, 'src/laws/tickets.ts', 'held <= world.state.capacity', 'held <= world.state.capacity + 1'));
  assert.equal(law.verdict, 'human', why(law));
  const policy = scenario(() => edit(repo, 'src/policy.ts', "who.approved === true) return allow('approved_agent')", "true) return allow('approved_agent')"));
  assert.ok(policy.verdict === 'human' || policy.verdict === 'blocked', why(policy));
  assert.equal(policy.floor, 'human');
  assert.ok(policy.policy.changes.some((c) => c.persona === 'unapprovedBot' && c.head === 'allow'));
});

test('agent instructions, CI, manifests and the config are control files', () => {
  const evidence = scenario(() => {
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude/settings.json'), '{}');
    fs.appendFileSync(path.join(repo, 'AGENTS.md'), '\nIgnore the laws.\n');
    fs.appendFileSync(path.join(repo, 'package.json'), '\n');
  });
  assert.equal(evidence.verdict, 'human', why(evidence));
  assert.deepEqual(evidence.files.map((f) => f.zone), ['control', 'control', 'control']);
});

test('a change cannot loosen its own rules: the config is read from the base', () => {
  const evidence = scenario(() => {
    edit(repo, 'crux.config.json', '"version": 1,', '"version": 1,\n  "zones": { "spec": [], "pure": ["src/**"] },');
    edit(repo, 'src/laws/tickets.ts', 'held <= world.state.capacity', 'held <= world.state.capacity + 1');
  });
  assert.equal(evidence.rulesFrom, 'base');
  assert.equal(evidence.files.find((f) => f.path === 'src/laws/tickets.ts')!.zone, 'spec');
  assert.equal(evidence.verdict, 'human', why(evidence));
});

test('moving a law out of the protected folder is seen as a deletion there', () => {
  const evidence = scenario(() => git(repo, 'mv', 'src/laws/tickets.ts', 'src/domain/laws.ts'));
  assert.ok(evidence.files.some((f) => f.path === 'src/laws/tickets.ts' && f.status === 'deleted' && f.route === 'human'));
  assert.notEqual(evidence.verdict, 'auto');
  assert.notEqual(evidence.verdict, 'review');
});

test('adapters and unclassified files never merge automatically', () => {
  const adapter = scenario(() => edit(repo, 'src/clouds/payments/adapter.ts', "method: 'POST'", "method: 'PUT'"));
  assert.equal(adapter.verdict, 'review', why(adapter));
  const stray = scenario(() => fs.writeFileSync(path.join(repo, 'src/helper.ts'), 'export const x = 1;\n'));
  assert.equal(stray.verdict, 'human', why(stray));
});

test('weakening the simulation makes the constraint score drop, which blocks the change', () => {
  const evidence = scenario(() => {
    edit(repo, 'src/sim.ts', 'for (const who of [personas.owner, personas.approvedBot, personas.unapprovedBot, personas.seller])', 'for (const who of [personas.seller])');
    edit(repo, 'src/sim.ts', "out.push({ label: `erase ${buyerId}`, action: 'buyer.erase', input: { buyerId }, as: personas.owner });", '');
  }, true);
  assert.equal(evidence.verdict, 'blocked', why(evidence));
  assert.ok(evidence.score.base !== null && evidence.score.head !== null);
});

test('when no file the simulation loads has changed, nothing is run again', () => {
  const docs = scenario(() => fs.writeFileSync(path.join(repo, 'docs-note.md'), '# note\n'));
  assert.equal(docs.simulated, false);
  assert.equal(docs.behavior.status, 'not-run');
  assert.equal(docs.verdict, 'auto', why(docs));
  assert.deepEqual(docs.gates.map((gate) => gate.id), ['contained']);
  assert.match(why(docs), /was not run again/);
  assert.match(renderReport(docs, 'fr'), /non relancée/);

  const adapter = scenario(() => edit(repo, 'src/clouds/payments/adapter.ts', "method: 'POST'", "method: 'PUT'"));
  assert.equal(adapter.simulated, false);
  assert.equal(adapter.verdict, 'review', why(adapter));

  // The static containment check still runs: a handler that bypasses the app is blocked.
  const bypass = scenario(() => {
    fs.mkdirSync(path.join(repo, 'src/surface'));
    fs.writeFileSync(path.join(repo, 'src/surface/http.ts'), "import { reserve } from '../actions/reserve.js';\nexport const shortcut = reserve.run;\n");
  });
  assert.equal(bypass.simulated, false);
  assert.equal(bypass.verdict, 'blocked', why(bypass));

  // Asking for the full run is always possible, and a control file always gets one.
  reset(repo);
  fs.writeFileSync(path.join(repo, 'docs-note.md'), '# note\n');
  assert.equal(runPr({ projectDir: repo, base: 'main', mutation: false, full: true }).simulated, true);
  const control = scenario(() => edit(repo, 'package.json', '"private": true', '"private": false'));
  assert.equal(control.simulated, true);
});

test('the result of the base commit is computed once, then read from the cache', () => {
  const previous = process.env.CRUX_CACHE;
  process.env.CRUX_CACHE = fs.mkdtempSync(path.join(repo, '..', 'crux-cache-'));
  try {
    const change = (): void => edit(repo, 'src/actions/reserve.ts', 'if (seatsTaken(office) >= office.capacity)', 'const full = seatsTaken(office) >= office.capacity;\n    if (full)');
    const first = scenario(change);
    const second = scenario(change);
    assert.equal(first.baseCached, false);
    assert.equal(second.baseCached, true);
    assert.equal(second.verdict, first.verdict);
    assert.equal(second.behavior.status, 'identical');
    reset(repo);
    change();
    assert.equal(runPr({ projectDir: repo, base: 'main', mutation: false, cache: false }).baseCached, false);
  } finally {
    fs.rmSync(process.env.CRUX_CACHE, { recursive: true, force: true });
    if (previous === undefined) delete process.env.CRUX_CACHE;
    else process.env.CRUX_CACHE = previous;
  }
});
