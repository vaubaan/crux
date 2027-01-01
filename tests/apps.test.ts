/**
 * Several apps in one project: each one runs in its own sandbox and passes its own gates;
 * coverage and score are judged once, on the union; `crux pr` compares app by app. A project
 * with one app behaves exactly as it always has.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runCheck, type CheckResult } from '../src/verify/check.js';
import { runPr } from '../src/verify/pr.js';
import { loadConfig, parseConfig } from '../src/verify/zones.js';
import { copyExample, copyRustExample, edit, exampleRepo, git, has } from './helpers.js';
import { addWaitlist, FULL_CHECK } from './waitlist.js';

const check = (dir: string, mutation = false): CheckResult => runCheck(dir, loadConfig(dir), mutation);
const gate = (result: CheckResult, id: string): string => result.gates.find((entry) => entry.id === id)?.detail ?? '(no gate)';
const failing = (result: CheckResult): string => result.gates.filter((entry) => !entry.ok).map((entry) => `${entry.id}: ${entry.detail}`).join(' | ');

function withCopy<T>(copy: () => string, work: (dir: string) => T): T {
  const dir = copy();
  try {
    return work(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the config lists the apps, or gives one sim', () => {
  const config = (body: object): string => JSON.stringify({ version: 1, ...body });
  assert.deepEqual(parseConfig(config({})).apps, [{ sim: 'src/sim.ts' }], 'no sim: the default one');
  assert.deepEqual(parseConfig(config({ sim: 'src/main-sim.ts' })).apps, [{ sim: 'src/main-sim.ts' }]);
  const two = parseConfig(config({ apps: [{ name: 'pipeline', sim: 'src/pipeline/sim.ts' }, { name: 'access', sim: 'src/access/sim.ts' }] }));
  assert.deepEqual(two.apps.map((app) => app.name), ['pipeline', 'access']);
  const refused: [object, RegExp][] = [
    [{ sim: 'src/sim.ts', apps: [{ name: 'a', sim: 'src/sim.ts' }] }, /"apps" or "sim", not both/],
    [{ apps: [] }, /non-empty list/],
    [{ apps: [{ sim: 'src/sim.ts' }] }, /apps\[0\]\.name must be the name of the app/],
    [{ apps: [{ name: 'a' }] }, /apps\[0\]\.sim must be the path/],
    [{ apps: [{ name: 'a', sim: 'src/a.ts' }, { name: 'a', sim: 'src/b.ts' }] }, /"a" is listed twice/],
    [{ apps: [{ name: 'a', sim: 'src/a.ts' }, { name: 'b', sim: 'src/b.py' }] }, /one language: "apps" mixes ts and python/],
    [{ apps: [{ name: 'a', sim: 'src/a_sim.py' }, { name: 'b', sim: 'src/b/sim.py' }] }, /Python simulations of a project sit in one folder/],
  ];
  for (const [body, message] of refused) assert.throws(() => parseConfig(config(body)), message);
});

test('a one-app project behaves exactly as today, whether the config gives "sim" or lists the app', () => {
  const plain = withCopy(copyExample, (dir) => check(dir, true));
  const listed = withCopy(copyExample, (dir) => {
    const file = path.join(dir, 'crux.config.json');
    const config = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    delete config.sim;
    config.apps = [{ name: 'ticket-box', sim: 'src/sim.ts' }];
    fs.writeFileSync(file, JSON.stringify(config));
    return check(dir, true);
  });
  assert.ok(plain.ok, failing(plain));
  assert.deepEqual(listed.gates, plain.gates, 'the same gates, word for word');
  assert.ok(plain.gates.every((entry) => !entry.detail.startsWith('[')), 'one app: no app name in front of any gate');
  const { ms: _a, ...plainReport } = plain.report;
  const { ms: _b, ...listedReport } = listed.report;
  assert.deepEqual(listedReport, plainReport, 'the same report');
  assert.equal(plain.apps.length, 1);
  assert.equal(plain.report, plain.apps[0]!.report, 'with one app, the report is the app\'s own');
});

test('each app passes its own gates, and the gate names the app that fails it', () => {
  const two = withCopy(copyExample, (dir) => (addWaitlist(dir, 'ts'), check(dir)));
  assert.ok(two.ok, failing(two));
  assert.deepEqual(two.apps.map((app) => app.name), ['ticket-box', 'waitlist']);
  assert.match(gate(two, 'loads'), /^\[ticket-box\] 6 actions, 10 laws, 2 clouds; \[waitlist\] 2 actions, 2 laws, 0 clouds$/);
  assert.match(gate(two, 'laws'), /^\[ticket-box\] 150 runs, \d+ steps, \d+ injected faults, no law broken; \[waitlist\] 150 runs, \d+ steps, 0 injected faults, no law broken$/);

  const broken = withCopy(copyExample, (dir) => {
    addWaitlist(dir, 'ts');
    edit(dir, FULL_CHECK.ts.file, FULL_CHECK.ts.from, FULL_CHECK.ts.to);
    return check(dir);
  });
  assert.equal(broken.ok, false);
  assert.match(gate(broken, 'laws'), /^\[waitlist\] \d+ of 150 runs broke a law\. First: \[waitlist-bounded\] 3 buyers wait for 2 seats \(seed \d+, step \d+\)$/, 'only the failing app is named');

  const misnamed = withCopy(copyExample, (dir) => (addWaitlist(dir, 'ts', { waitlist: 'queue' }), check(dir)));
  assert.equal(misnamed.ok, false);
  assert.equal(gate(misnamed, 'loads'), '[queue] "src/waitlist-sim.ts" simulates the app "waitlist", and crux.config.json names it "queue".');
  assert.deepEqual(misnamed.gates.map((entry) => entry.id), ['loads'], 'an app that does not load stops the check, as with one app');
});

test('coverage and score are judged once, on the union of the apps', () => {
  const two = withCopy(copyExample, (dir) => (addWaitlist(dir, 'ts'), check(dir, true)));
  assert.ok(two.ok, failing(two));
  const [box, waitlist] = two.apps.map((app) => app.report);
  const statements = (report: typeof box, file: string): number[] => (report!.coverage!.files[file] ?? []).map((statement) => statement[2]);
  // Each app sees every pure file: the one it loads, and the others as never loaded.
  assert.equal(box!.coverage!.statements, waitlist!.coverage!.statements);
  assert.equal(two.report.coverage!.statements, box!.coverage!.statements, 'a file is counted once, not once per app');
  assert.ok(statements(box, 'src/actions/waitlist.ts').every((hit) => !hit), 'the box office never runs the waiting list');
  assert.ok(statements(two.report, 'src/actions/waitlist.ts').every((hit) => hit), 'the union: the waiting list ran it');
  assert.equal(two.report.coverage!.hit, two.report.coverage!.statements);
  assert.equal(two.coverage, 1);

  // The shared domain file: one mutant per fingerprint, caught if either app's laws catch it.
  const shared = (report: typeof box): Map<string, string> =>
    new Map((report!.mutation?.mutants ?? []).filter((m) => m.file === 'src/domain/tickets.ts').map((m) => [m.fingerprint, m.status]));
  const united = shared(two.report);
  assert.ok(united.size > 0);
  assert.deepEqual([...united.keys()].sort(), [...shared(box).keys()].sort(), 'the union has each shared mutant once');
  for (const [fingerprint, status] of shared(waitlist)) {
    if (status === 'killed') assert.equal(united.get(fingerprint), 'killed', 'caught by the waiting list: caught');
  }
  for (const [fingerprint, status] of shared(box)) {
    if (status === 'killed') assert.equal(united.get(fingerprint), 'killed', 'caught by the box office: caught');
  }
  const m = two.report.mutation!;
  assert.equal(m.total, m.mutants.length);
  assert.equal(two.score, m.killed / (m.killed + m.survived));
  assert.match(gate(two, 'score'), /^constraint score \d+%, minimum 60% \(\d+ caught, \d+ not caught, \d+ without effect\)$/, 'no app name: judged once');
});

test('crux pr compares app by app, and names the app whose behavior changed', () => {
  const repo = exampleRepo((() => {
    const dir = copyExample();
    addWaitlist(dir, 'ts');
    return dir;
  })());
  try {
    edit(repo, 'src/actions/waitlist.ts', "outcome: 'not_waiting'", "outcome: 'absent'");
    const evidence = runPr({ projectDir: repo, base: 'main', mutation: false });
    assert.equal(evidence.behavior.status, 'different');
    assert.equal(evidence.behavior.firstDifference?.app, 'waitlist');
    assert.deepEqual(evidence.apps?.map((app) => [app.name, app.behavior.status]), [['ticket-box', 'identical'], ['waitlist', 'different']]);
    assert.ok(evidence.reasons.some((reason) => /^Behavior changed in waitlist \(seed \d+, step \d+\): ".*" became ".*absent.*"\.$/.test(reason.en)), JSON.stringify(evidence.reasons));
    assert.equal(evidence.verdict, 'review');
    assert.equal(evidence.policy.matrix, undefined, 'each app has its own matrix, in apps');
    assert.ok(evidence.apps?.every((app) => app.matrix));

    git(repo, 'checkout', '-q', '--', '.');
    edit(repo, 'src/waitlist-app.ts', "role === 'owner' || role === 'member'", "role === 'owner' || role === 'member' || role === 'viewer'");
    const policy = runPr({ projectDir: repo, base: 'main', mutation: false });
    assert.equal(policy.verdict, 'human');
    assert.ok(policy.policy.changes.length > 0);
    assert.ok(policy.policy.changes.every((change) => change.app === 'waitlist' && change.persona === 'viewer'), JSON.stringify(policy.policy.changes));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('crux pr on a one-app project: no app names, no apps list', () => {
  const repo = exampleRepo();
  try {
    edit(repo, 'src/actions/reserve.ts', "outcome: 'sold_out'", "outcome: 'full'");
    const evidence = runPr({ projectDir: repo, base: 'main', mutation: false });
    assert.equal(evidence.behavior.status, 'different');
    assert.equal(evidence.behavior.firstDifference?.app, undefined);
    assert.equal(evidence.apps, undefined);
    assert.equal(evidence.appsChanged, undefined);
    assert.ok(evidence.policy.matrix);
    assert.ok(evidence.reasons.some((reason) => reason.en.startsWith('Behavior changed (seed ')), JSON.stringify(evidence.reasons));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('crux pr: an app added in the head is run, said, and goes to a human', () => {
  // Zones come from the base: the new app's files are classified there first.
  const repo = exampleRepo((() => {
    const dir = copyExample();
    addWaitlist(dir, 'ts', {}, false);
    return dir;
  })());
  try {
    addWaitlist(repo, 'ts');
    const evidence = runPr({ projectDir: repo, base: 'main', mutation: false });
    assert.deepEqual(evidence.appsChanged, { added: ['waitlist'], removed: [] });
    assert.deepEqual(evidence.apps?.map((app) => [app.name, app.behavior.status]), [['ticket-box', 'identical'], ['waitlist', 'no-base']]);
    assert.equal(evidence.verdict, 'human', 'crux.config.json changed: control zone');
    assert.ok(evidence.reasons.some((reason) => reason.en === 'The change adds the app(s) waitlist: only the apps on both sides are compared.'));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('Rust: one crate exports several sims, and the verifier chooses by app name', { skip: !has('cargo') }, () => {
  withCopy(copyRustExample, (dir) => {
    addWaitlist(dir, 'rust', { waitlist: 'queue' });
    const misnamed = check(dir);
    assert.match(gate(misnamed, 'loads'), /^\[queue\] The crate exports no simulation of the app "queue" \(it exports: ticket-box, waitlist\)/);
    const file = path.join(dir, 'crux.config.json');
    const config = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    delete config.apps;
    config.sim = 'src/sim.rs';
    fs.writeFileSync(file, JSON.stringify(config));
    const unnamed = check(dir);
    assert.match(gate(unnamed, 'loads'), /^The crate exports 2 simulations \(ticket-box, waitlist\): list them in crux\.config\.json under "apps", with their names\.$/);
  });
});
