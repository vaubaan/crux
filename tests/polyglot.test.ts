/**
 * Python and Rust projects, driven by the same engine as TypeScript ones.
 *
 * The three ticket-box examples are the same application. Run on the same seeds they
 * must produce the same behavior, step for step: that is the conformance test of the
 * Python and Rust kernels against the TypeScript one.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCheck, type CheckResult } from '../src/verify/check.js';
import { runPr } from '../src/verify/pr.js';
import { containment } from '../src/verify/contain.js';
import { ownUnit } from '../src/verify/rust.js';
import { loadConfig } from '../src/verify/zones.js';
import { copyExample, copyRustExample, edit, EXAMPLE, exampleRepo, has, PYTHON_EXAMPLE, RUST_EXAMPLE } from './helpers.js';
import { addWaitlist, FULL_CHECK, type Lang } from './waitlist.js';

const python = has('python3');
const rust = has('cargo');
const failing = (result: CheckResult): string => result.gates.filter((gate) => !gate.ok).map((gate) => `${gate.id}: ${gate.detail}`).join(' | ');
const check = (dir: string, mutation = false): CheckResult => runCheck(dir, loadConfig(dir), mutation);

/** Copies an example, applies edits, runs the check, and cleans up. */
function changed(copy: () => string, change: (dir: string) => void): CheckResult {
  const dir = copy();
  try {
    change(dir);
    return check(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

let reference: CheckResult | undefined;
const typescript = (): CheckResult => (reference ??= check(EXAMPLE));

for (const [name, dir, available] of [['Python', PYTHON_EXAMPLE, python], ['Rust', RUST_EXAMPLE, rust]] as const) {
  test(`${name}: the example is green and behaves exactly like the TypeScript one`, { skip: !available }, () => {
    const result = check(dir);
    assert.ok(result.ok, failing(result));
    const mine = result.report.sim!;
    const theirs = typescript().report.sim!;
    assert.equal(mine.stepsRun, theirs.stepsRun);
    assert.deepEqual(mine.digests, theirs.digests, 'same seeds, same behavior, step for step');
    assert.deepEqual(result.report.matrix, typescript().report.matrix, 'same who-may-do-what matrix');
  });
}

// A law on what may never change reads world.prev. The same bug, written in each language,
// must be caught by that law, at the same seed and step.
test('a law that compares world.prev with the state catches the same bug in the three languages', { skip: !python || !rust }, () => {
  const ts = changed(copyExample, (dir) =>
    edit(dir, 'src/actions/erase.ts', "  run: (office, input: { buyerId: string }) => {\n", "  run: (office, input: { buyerId: string }) => {\n    for (const t of Object.values(office.tickets)) if (t.buyerId === input.buyerId) delete office.tickets[t.id];\n"));
  const py = changed(() => copyExample(PYTHON_EXAMPLE), (dir) =>
    edit(dir, 'src/actions/erase.py', '    """Right to be forgotten: drops the buyer\'s e-mail everywhere we keep it."""\n', '    """Right to be forgotten: drops the buyer\'s e-mail everywhere we keep it."""\n    office["tickets"] = {k: t for k, t in office["tickets"].items() if t["buyerId"] != input["buyerId"]}\n'));
  const rs = changed(copyRustExample, (dir) =>
    edit(dir, 'src/actions/erase.rs', '    for ticket in office.tickets.values_mut() {', '    office.tickets.retain(|_, t| t.buyer_id != input.buyer_id);\n    for ticket in office.tickets.values_mut() {'));
  const laws = (result: CheckResult): string => result.gates.find((gate) => gate.id === 'laws')!.detail;
  assert.match(laws(ts), /First: \[tickets-are-kept\] ticket \S+ disappeared after buyer\.erase/);
  assert.equal(laws(py), laws(ts));
  assert.equal(laws(rs), laws(ts));
});

// Parts owned elsewhere. The capacity becomes the venue's, and the venue adds seats: the
// same environment in each language gives the same runs, and the same action that writes
// the capacity breaks crux/outside-untouched at the same seed and step.
const VENUE = "Seats of the venue, set by the venue's own system.";
function venue(lang: 'ts' | 'python' | 'rust', bug: boolean): (dir: string) => void {
  return (dir) => {
    if (lang === 'ts') {
      edit(dir, 'src/app.ts', '  laws,\n});', `  laws,\n  outside: { capacity: ${JSON.stringify(VENUE)} },\n});`);
      edit(dir, 'src/sim.ts', "  settle: () => [{ action: 'system.reconcile', as: personas.system }],\n", "  settle: () => [{ action: 'system.reconcile', as: personas.system }],\n  environment: (world) => (world.state.capacity < 4 ? [{ label: 'the venue adds a seat', part: 'capacity', value: world.state.capacity + 1 }] : []),\n");
      if (bug) edit(dir, 'src/actions/reserve.ts', "return { state: office, outcome: 'sold_out' };", "{ office.capacity += 1; return { state: office, outcome: 'sold_out' }; }");
    } else if (lang === 'python') {
      edit(dir, 'src/app.py', '    laws=laws,\n)', `    laws=laws,\n    outside={"capacity": ${JSON.stringify(VENUE)}},\n)`);
      edit(dir, 'src/sim.py', 'scenarios=scenarios, settle=settle)', 'scenarios=scenarios, settle=settle, environment=environment)');
      edit(dir, 'src/sim.py', 'def settle(world):', 'def environment(world):\n    capacity = world.state["capacity"]\n    return [{"label": "the venue adds a seat", "part": "capacity", "value": capacity + 1}] if capacity < 4 else []\n\n\ndef settle(world):');
      if (bug) edit(dir, 'src/actions/reserve.py', '        return step(office, "sold_out")', '        office["capacity"] += 1\n        return step(office, "sold_out")');
    } else {
      edit(dir, 'src/app.rs', '        outside: vec![],', `        outside: vec![("capacity", ${JSON.stringify(VENUE)})],`);
      edit(dir, 'src/sim.rs', 'environment: |_| vec![]', 'environment: |world| if world.state.capacity < 4 { vec![crux::Change::new("the venue adds a seat", "capacity", world.state.capacity + 1)] } else { vec![] }');
      if (bug) edit(dir, 'src/actions/reserve.rs', '        return Step::new(office, "sold_out");', '        office.capacity += 1;\n        return Step::new(office, "sold_out");');
    }
  };
}

test('an outside part and its environment behave the same in the three languages', { skip: !python || !rust }, () => {
  const ts = changed(copyExample, venue('ts', false));
  assert.ok(ts.ok, failing(ts));
  assert.ok(ts.report.sim!.environment!.capacity! > 0, 'the venue added seats');
  assert.match(ts.gates.find((gate) => gate.id === 'laws')!.detail, /injected faults, \d+ environment changes, no law broken/);
  for (const other of [changed(() => copyExample(PYTHON_EXAMPLE), venue('python', false)), changed(copyRustExample, venue('rust', false))]) {
    assert.ok(other.ok, failing(other));
    assert.deepEqual(other.report.sim!.digests, ts.report.sim!.digests, 'same seeds, same behavior, step for step');
    assert.deepEqual(other.report.sim!.environment, ts.report.sim!.environment);
  }
  const laws = (result: CheckResult): string => result.gates.find((gate) => gate.id === 'laws')!.detail;
  const bug = changed(copyExample, venue('ts', true));
  assert.match(laws(bug), /First: \[crux\/outside-untouched\] ticket\.reserve changed "capacity", a part owned elsewhere \(Seats of the venue/);
  assert.equal(laws(changed(() => copyExample(PYTHON_EXAMPLE), venue('python', true))), laws(bug));
  assert.equal(laws(changed(copyRustExample, venue('rust', true))), laws(bug));
});

// Several apps. The waiting list is added to each example, in its own language: each app
// gives the same runs in the three, and the same bug breaks the same law with the same
// words, the app named in front.
function twoApps(lang: Lang, bug: boolean): (dir: string) => void {
  return (dir) => {
    addWaitlist(dir, lang);
    if (bug) edit(dir, FULL_CHECK[lang].file, FULL_CHECK[lang].from, FULL_CHECK[lang].to);
  };
}

test('several apps in one project behave the same in the three languages', { skip: !python || !rust }, () => {
  const copies: Record<Lang, () => string> = { ts: copyExample, python: () => copyExample(PYTHON_EXAMPLE), rust: copyRustExample };
  const ts = changed(copies.ts, twoApps('ts', false));
  assert.ok(ts.ok, failing(ts));
  assert.deepEqual(ts.apps.map((app) => app.name), ['ticket-box', 'waitlist']);
  assert.deepEqual(ts.apps[0]!.report.sim!.digests, typescript().report.sim!.digests, 'the box office runs as it does alone');
  for (const lang of ['python', 'rust'] as const) {
    const other = changed(copies[lang], twoApps(lang, false));
    assert.ok(other.ok, `${lang}: ${failing(other)}`);
    for (const [i, app] of other.apps.entries()) {
      assert.equal(app.name, ts.apps[i]!.name);
      assert.deepEqual(app.report.sim!.digests, ts.apps[i]!.report.sim!.digests, `${lang}, ${app.name}: same seeds, same behavior, step for step`);
    }
  }
  const laws = (result: CheckResult): string => result.gates.find((gate) => gate.id === 'laws')!.detail;
  const bug = changed(copies.ts, twoApps('ts', true));
  assert.match(laws(bug), /^\[waitlist\] \d+ of 150 runs broke a law\. First: \[waitlist-bounded\] 3 buyers wait for 2 seats/);
  assert.equal(laws(changed(copies.python, twoApps('python', true))), laws(bug));
  assert.equal(laws(changed(copies.rust, twoApps('rust', true))), laws(bug));
});

// --- Python -----------------------------------------------------------------------------
const PY_RUN = '    """Holds a seat and asks the payment provider to charge the buyer."""';
const pythonWith = (inject: string, header = ''): CheckResult =>
  changed(() => copyExample(PYTHON_EXAMPLE), (dir) => {
    if (inject) edit(dir, 'src/actions/reserve.py', PY_RUN, `${PY_RUN}\n    ${inject}`);
    if (header) fs.writeFileSync(path.join(dir, 'src/actions/reserve.py'), `${header}\n${fs.readFileSync(path.join(dir, 'src/actions/reserve.py'), 'utf8')}`);
  });

const pythonCases: [string, string, string, RegExp][] = [
  ['a denied standard module', '', 'import os', /import denied.*"os"/],
  ['a denied module imported inside a function', 'import socket', '', /import denied.*"socket"/],
  ['__import__ by name', '__import__("subprocess")', '', /import denied.*"subprocess"/],
  ['a fake imported from verified code', '', 'from clouds.payments.fake import payments_fake', /"pure" file may not import a "sim" file/],
  ['an adapter imported from verified code', '', 'from clouds.payments.adapter import payments_adapter', /"pure" file may not import a "edge" file/],
  ['an undeclared package', '', 'import requests', /import denied.*"requests"/],
  ['the clock reached through another module', 'import typing; typing.sys.modules["time"].time()', '', /time\.time\(\) reads the wall clock/],
  ['datetime.now', 'import datetime; datetime.datetime.now()', '', /wall clock/],
  ['randomness reached through another module', 'import typing; typing.sys.modules["random"].random()', '', /not seeded/],
  ['print', 'print("x")', '', /print\(\) bypasses masked logging/],
  ['open', 'open("/etc/hostname")', '', /open\(\) touches the filesystem/],
  ['a process started through another module', 'import typing; typing.sys.modules["os"].system("true")', '', /os\.system starts a process/],
  ['eval', 'eval("1")', '', /eval\(\) runs code the verifier cannot see/],
];
for (const [name, inject, header, expected] of pythonCases) {
  test(`Python: ${name} is refused or reported`, { skip: !python }, () => {
    const result = pythonWith(inject, header);
    assert.equal(result.ok, false);
    assert.match(failing(result), expected);
  });
}

test('Python: hidden state outside the app state is caught by the replay check', { skip: !python }, () => {
  const result = pythonWith('global CALLS; CALLS += 1\n    if CALLS % 7 == 0:\n        return step(office, "sold_out")', 'CALLS = 0');
  assert.equal(result.ok, false);
  assert.match(failing(result), /deterministic|laws/);
});

test('Python: mutation testing finds the same open question as in TypeScript', { skip: !python }, () => {
  const result = check(PYTHON_EXAMPLE, true);
  assert.ok(result.ok, failing(result));
  assert.ok(result.score !== null && result.score >= 0.7, `score ${result.score}`);
  const survivors = result.report.mutation!.mutants.filter((mutant) => mutant.status === 'survived');
  assert.ok(survivors.some((mutant) => mutant.file === 'src/actions/erase.py' && mutant.op === 'guard'), 'erasing one buyer may wipe the others');
});

test('Python: a behavior-preserving refactor merges automatically, a broken law is blocked', { skip: !python }, () => {
  const dir = exampleRepo(copyExample(PYTHON_EXAMPLE));
  try {
    edit(dir, 'src/actions/reserve.py', '    if seats_taken(office) >= office["capacity"]:', '    full = seats_taken(office) >= office["capacity"]\n    if full:');
    const refactor = runPr({ projectDir: dir, base: 'main', mutation: false });
    assert.equal(refactor.verdict, 'auto', JSON.stringify(refactor.reasons));
    edit(dir, 'src/actions/reserve.py', 'full = seats_taken(office) >= office["capacity"]', 'full = seats_taken(office) > office["capacity"]');
    assert.equal(runPr({ projectDir: dir, base: 'main', mutation: false }).verdict, 'blocked');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- Rust -------------------------------------------------------------------------------
const RS_RUN = 'fn run(mut office: BoxOffice, input: Value, _ctx: &Ctx) -> Step<BoxOffice> {';
const rustWith = (inject: string, header = ''): CheckResult =>
  changed(copyRustExample, (dir) => {
    if (inject) edit(dir, 'src/actions/reserve.rs', RS_RUN, `${RS_RUN}\n    ${inject}`);
    if (header) fs.writeFileSync(path.join(dir, 'src/actions/reserve.rs'), `${header}\n${fs.readFileSync(path.join(dir, 'src/actions/reserve.rs'), 'utf8')}`);
  });

const rustCases: [string, string, string, RegExp][] = [
  ['the wall clock', 'let _ = std::time::SystemTime::now();', '', /SystemTime reads the wall clock/],
  ['the filesystem', 'let _ = std::fs::read("/etc/hostname");', '', /std::fs touches the filesystem/],
  ['println', 'println!("x");', '', /println!\(\) bypasses masked logging/],
  ['unsafe code', 'let _ = unsafe { *(&1u8 as *const u8) };', '', /unsafe code is not available/],
  ['a fake used from verified code', '', 'use crate::clouds::payments::fake::payments_fake;', /"pure" file may not use a "sim" file/],
];
for (const [name, inject, header, expected] of rustCases) {
  test(`Rust: ${name} is refused or reported`, { skip: !rust }, () => {
    const result = rustWith(inject, header);
    assert.equal(result.ok, false);
    assert.match(failing(result), expected);
  });
}

test('Rust: a module that asks its host for anything is not loaded', () => {
  // The smallest module with one import: (import "env" "leak" (func)).
  const bytes = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, 12, 1, 3, 0x65, 0x6e, 0x76, 4, 0x6c, 0x65, 0x61, 0x6b, 0, 0];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-wasm-'));
  try {
    const wasm = path.join(dir, 'app.wasm');
    fs.writeFileSync(wasm, Buffer.from(bytes));
    const job = { root: dir, config: loadConfig(RUST_EXAMPLE), mutation: false, nonce: 'n', rust: { wasm, registry: { statements: [], mutants: [] }, orphans: [], purity: [] } };
    const runner = fileURLToPath(new URL('../src/verify/runner-wasm.js', import.meta.url));
    const out = spawnSync(process.execPath, [runner], { input: JSON.stringify(job), encoding: 'utf8' }).stdout;
    const report = JSON.parse(out.slice(out.lastIndexOf('@@CRUX-REPORT@@n:') + 17)) as { ok: boolean; error: { kind: string; message: string } };
    assert.equal(report.ok, false);
    assert.equal(report.error.kind, 'import_denied');
    assert.match(report.error.message, /env\.leak/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Rust: a panic is a crash the laws see, and the run goes on', { skip: !rust }, () => {
  const result = rustWith('if input["ticketId"] == "t3" { panic!("boom"); }');
  assert.equal(result.ok, false);
  assert.match(failing(result), /crux\/no-crash\] panic: boom/);
});

test('Rust: mutation testing finds the same open question as in TypeScript', { skip: !rust }, () => {
  const result = check(RUST_EXAMPLE, true);
  assert.ok(result.ok, failing(result));
  assert.ok(result.score !== null && result.score >= 0.7, `score ${result.score}`);
  const survivors = result.report.mutation!.mutants.filter((mutant) => mutant.status === 'survived');
  assert.ok(survivors.some((mutant) => mutant.file === 'src/actions/erase.rs' && mutant.op === 'guard'), 'erasing one buyer may wipe the others');
});

test('Rust: a behavior-preserving refactor merges automatically, a broken law is blocked', { skip: !rust }, () => {
  const dir = exampleRepo(copyRustExample());
  try {
    edit(dir, 'src/actions/reserve.rs', '    if seats_taken(&office) >= office.capacity {', '    let full = seats_taken(&office) >= office.capacity;\n    if full {');
    const refactor = runPr({ projectDir: dir, base: 'main', mutation: false });
    assert.equal(refactor.verdict, 'auto', JSON.stringify(refactor.reasons));
    edit(dir, 'src/actions/reserve.rs', 'let full = seats_taken(&office) >= office.capacity;', 'let full = seats_taken(&office) > office.capacity;');
    assert.equal(runPr({ projectDir: dir, base: 'main', mutation: false }).verdict, 'blocked');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Every project made from the template has the same crate name. Cargo used to share one output
// directory between them, and a project with nothing to rebuild loaded the module of the last
// project built.
const RS_BREAK = ['    if seats_taken(&office) >= office.capacity {', '    if seats_taken(&office) > office.capacity {'] as const;

test('Rust: the build copy of Cargo.toml tags the version, and only in [package]', () => {
  const manifest = '[package]\nname = "shop"\nversion = "0.1.0"\n\n[dependencies]\nserde = { version = "1" }\n';
  assert.equal(ownUnit(manifest, 'abc'), '[package]\nname = "shop"\nversion = "0.1.0+crux.abc"\n\n[dependencies]\nserde = { version = "1" }\n');
  assert.equal(ownUnit('[package]\nname = "shop"\nversion = "0.1.0+local"\n', 'abc'), '[package]\nname = "shop"\nversion = "0.1.0+crux.abc"\n');
  assert.equal(ownUnit('[package]\nname = "shop"\n', 'abc'), '[package]\nversion = "0.0.0+crux.abc"\nname = "shop"\n');
  assert.equal(ownUnit('[package]\nname = "shop"\nversion.workspace = true\n', 'abc'), '[package]\nname = "shop"\nversion.workspace = true\n');
});

test('Rust: two projects with the same crate name each run their own module', { skip: !rust }, () => {
  const a = copyRustExample();
  const b = copyRustExample();
  try {
    const first = check(a, true);
    assert.ok(first.ok, failing(first));
    edit(b, 'src/actions/reserve.rs', ...RS_BREAK);
    assert.equal(check(b, false).ok, false, 'B, without mutation, breaks a law');
    // A has nothing to rebuild: it must still load its own module, mutants included.
    const again = check(a, true);
    assert.ok(again.ok, failing(again));
    const decided = (result: CheckResult) => result.report.mutation!.mutants.filter((mutant) => mutant.status === 'killed' || mutant.status === 'survived').length;
    assert.ok(decided(first) > 0);
    assert.equal(decided(again), decided(first));
  } finally {
    fs.rmSync(a, { recursive: true, force: true });
    fs.rmSync(b, { recursive: true, force: true });
  }
});

test('Rust: a second crux pr with no change judges the head, not the base', { skip: !rust }, () => {
  const dir = exampleRepo(copyRustExample());
  try {
    edit(dir, 'src/actions/reserve.rs', ...RS_BREAK);
    assert.equal(runPr({ projectDir: dir, base: 'main', mutation: false }).verdict, 'blocked');
    const again = runPr({ projectDir: dir, base: 'main', mutation: false });
    assert.equal(again.verdict, 'blocked', JSON.stringify(again.reasons));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- containment: code outside the container must go through the app ----------------------
test('TypeScript: a handler that calls an action directly is reported', () => {
  const result = changed(copyExample, (dir) => {
    fs.mkdirSync(path.join(dir, 'src/surface'));
    fs.writeFileSync(path.join(dir, 'src/surface/http.ts'), "import { reserve } from '../actions/reserve.js';\nexport const shortcut = reserve.run;\n");
  });
  assert.equal(result.ok, false);
  assert.match(failing(result), /contained: .*src\/surface\/http\.ts imports src\/actions\/reserve\.ts \(pure\)/);
});

test('TypeScript: importing only types from the logic is not a bypass', () => {
  const result = changed(copyExample, (dir) => {
    fs.mkdirSync(path.join(dir, 'src/surface'));
    fs.writeFileSync(path.join(dir, 'src/surface/http.ts'), "import type { BoxOffice } from '../domain/tickets.js';\nexport type Seen = BoxOffice;\n");
  });
  assert.ok(result.ok, failing(result));
});

test('Python: a handler that calls an action directly is reported', { skip: !python }, () => {
  const result = changed(() => copyExample(PYTHON_EXAMPLE), (dir) => {
    fs.mkdirSync(path.join(dir, 'src/surface'));
    fs.writeFileSync(path.join(dir, 'src/surface/http.py'), 'from actions.reserve import reserve\n\nshortcut = reserve.run\n');
  });
  assert.equal(result.ok, false);
  assert.match(failing(result), /contained: .*src\/surface\/http\.py imports src\/actions\/reserve\.py \(pure\)/);
});

test('Rust: a handler that calls an action directly is reported', { skip: !rust }, () => {
  const result = changed(copyRustExample, (dir) => {
    fs.appendFileSync(path.join(dir, 'src/surface/start.rs'), '\npub fn shortcut() -> &\'static str { crate::actions::reserve::reserve().name }\n');
  });
  assert.equal(result.ok, false);
  assert.match(failing(result), /contained: .*src\/surface\/start\.rs imports src\/actions\/reserve\.rs \(pure\)/);
});

// --- a law that uses pure code checks the code with itself ---------------------------------
// The examples copy the check into the law. Importing the domain helper instead is reported,
// the same way in the three languages; types are not, since a type carries no mutant.
const lawUses = (copy: () => string, change: (dir: string) => void): string[] => {
  const dir = copy();
  try {
    change(dir);
    return containment(dir, loadConfig(dir)).lawImports;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('a law that imports a helper from the pure zone is reported in the three languages', { skip: !python }, () => {
  const none = (dir: string): void => void dir;
  assert.deepEqual(lawUses(copyExample, none), []);
  assert.deepEqual(lawUses(() => copyExample(PYTHON_EXAMPLE), none), []);
  assert.deepEqual(lawUses(copyRustExample, none), [], 'BoxOffice and Status are types: not reported');

  assert.deepEqual(
    lawUses(copyExample, (dir) => edit(dir, 'src/laws/tickets.ts', "import type { BoxOffice, Ticket } from '../domain/tickets.js';", "import { holdsSeat as fromDomain, type BoxOffice, type Ticket } from '../domain/tickets.js';\nexport const reused = fromDomain;")),
    ['src/laws/tickets.ts uses holdsSeat from src/domain/tickets.ts (pure)'],
  );
  assert.deepEqual(
    lawUses(() => copyExample(PYTHON_EXAMPLE), (dir) => edit(dir, 'src/laws/tickets.py', 'from crux import law\n', 'from crux import law\nfrom domain import tickets as domain\nfrom domain.tickets import holds_seat as from_domain\n')),
    ['src/laws/tickets.py uses the module from src/domain/tickets.py (pure)'],
  );
  assert.deepEqual(
    lawUses(copyRustExample, (dir) => edit(dir, 'src/laws.rs', 'use crate::domain::tickets::{BoxOffice, Status};', 'use crate::domain::tickets::{holds_seat, BoxOffice, Status};')),
    ['src/laws.rs uses holds_seat from src/domain/tickets.rs (pure)'],
  );
});

test('crux check prints the warning without failing a gate, and lists it in --json', () => {
  const dir = copyExample();
  try {
    edit(dir, 'src/laws/tickets.ts', "import type { BoxOffice, Ticket } from '../domain/tickets.js';", "import { holdsSeat as fromDomain, type BoxOffice, type Ticket } from '../domain/tickets.js';\nexport const reused = fromDomain;");
    const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
    const run = spawnSync(process.execPath, [cli, 'check', dir, '--no-mutation', '--json'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout) as { ok: boolean; warnings: string[] };
    assert.equal(out.ok, true);
    assert.deepEqual(out.warnings, ['src/laws/tickets.ts uses holdsSeat from src/domain/tickets.ts (pure): a mutant there changes the code and the law together. Write the check in the law itself.']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- crux init ----------------------------------------------------------------------------
for (const [stack, available] of [['ts', true], ['python', python], ['rust', rust]] as const) {
  test(`crux init --stack ${stack} creates a project that is green`, { skip: !available }, () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-init-'));
    try {
      const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
      const dir = path.join(parent, 'shop');
      const created = spawnSync(process.execPath, [cli, 'init', dir, '--stack', stack], { encoding: 'utf8' });
      assert.equal(created.status, 0, created.stderr);
      assert.ok(fs.existsSync(path.join(dir, '.gitignore')) && fs.existsSync(path.join(dir, 'AGENTS.md')));
      const result = check(fs.realpathSync(dir));
      assert.ok(result.ok, failing(result));
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  });
}

test('crux init refuses an unknown stack', () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  assert.equal(spawnSync(process.execPath, [cli, 'init', path.join(os.tmpdir(), 'crux-never'), '--stack', 'cobol'], { encoding: 'utf8' }).status, 2);
});

// --- production runtimes of the other languages -----------------------------------------------
test('Python: the production runtime recovers pending effects and keeps its counter', { skip: !python }, () => {
  const tests = fileURLToPath(new URL('../../python/tests', import.meta.url));
  const run = spawnSync('python3', ['-I', '-B', '-m', 'unittest', 'discover', '-s', tests], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('Rust: the production runtime recovers pending effects and keeps its counter', { skip: !rust }, () => {
  const manifest = fileURLToPath(new URL('../../rust/crux/Cargo.toml', import.meta.url));
  const run = spawnSync('cargo', ['test', '--manifest-path', manifest], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr.split('\n').slice(-15).join('\n'));
});

// --- the verifier installed inside the project it checks ----------------------------------------
test('crux works when it is installed in node_modules of the project it verifies', () => {
  const dir = copyExample();
  try {
    const repo = fileURLToPath(new URL('../..', import.meta.url));
    const own = path.join(dir, 'node_modules', '@vaubaan', 'crux');
    fs.mkdirSync(own, { recursive: true });
    fs.cpSync(path.join(repo, 'dist'), path.join(own, 'dist'), { recursive: true });
    fs.copyFileSync(path.join(repo, 'package.json'), path.join(own, 'package.json'));
    fs.symlinkSync(path.join(repo, 'node_modules', 'typescript'), path.join(dir, 'node_modules', 'typescript'));
    const run = spawnSync(process.execPath, [path.join(own, 'dist', 'src', 'cli.js'), 'check', dir, '--no-mutation'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    // Project code still cannot reach into node_modules by a relative path.
    edit(dir, 'src/actions/reserve.ts', 'run: (office, input: ReserveInput) => {', "run: (office, input: ReserveInput) => {\n    void import('../../node_modules/typescript/lib/typescript.js');");
    const escaped = spawnSync(process.execPath, [path.join(own, 'dist', 'src', 'cli.js'), 'check', dir, '--no-mutation'], { encoding: 'utf8' });
    assert.equal(escaped.status, 1);
    assert.match(escaped.stdout, /import denied|FAIL/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
