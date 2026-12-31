/**
 * Evasion suite. Each case hides forbidden behavior in verified code in a way a
 * syntactic linter misses. The sandbox must refuse or report every one of them.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runCheck } from '../src/verify/check.js';
import { loadConfig } from '../src/verify/zones.js';
import { copyExample, edit } from './helpers.js';

const RUN = 'run: (office, input: ReserveInput) => {';

/** Injects code at the start of the `ticket.reserve` action, then runs the check. */
function checkWith(inject: string, header = ''): ReturnType<typeof runCheck> {
  const dir = copyExample();
  if (inject) edit(dir, 'src/actions/reserve.ts', RUN, `${RUN}\n    ${inject}`);
  if (header) fs.writeFileSync(path.join(dir, 'src/actions/reserve.ts'), `${header}\n${fs.readFileSync(path.join(dir, 'src/actions/reserve.ts'), 'utf8')}`);
  try {
    return runCheck(dir, loadConfig(dir), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const failing = (result: ReturnType<typeof runCheck>): string => result.gates.filter((gate) => !gate.ok).map((gate) => `${gate.id}: ${gate.detail}`).join(' | ');

test('the untouched example is green', () => {
  const result = checkWith('');
  assert.ok(result.ok, failing(result));
});

const tripwires: [string, string, RegExp][] = [
  ['Date.now through a computed key', "void Date['now']();", /wall clock/],
  ['new Date()', 'void new Date();', /wall clock/],
  ['Math.random through an alias', 'const r = Math; void r.random();', /not seeded/],
  ['performance.now', 'void performance.now();', /wall clock/],
  ['crypto.randomUUID', 'void globalThis.crypto.randomUUID();', /not seeded/],
  ['console through an alias', "const c = console; c.log('x');", /console/],
  ['setTimeout', 'setTimeout(() => {}, 0);', /schedules work/],
  ['fetch through an alias', "const f = globalThis['fetch']; try { void f('http://x'); } catch {}", /network/],
];
for (const [name, code, expected] of tripwires) {
  test(`tripwire: ${name}`, () => {
    const result = checkWith(code);
    assert.equal(result.ok, false);
    assert.match(failing(result), expected);
    assert.match(failing(result), /src\/actions\/reserve\.ts:\d+/, 'the report points at the offending line');
  });
}

const denied: [string, string, string][] = [
  ['a Node built-in', '', "import fs from 'node:fs';\nvoid fs;"],
  ['child_process', '', "import { execSync } from 'node:child_process';\nvoid execSync;"],
  ['createRequire', '', "import { createRequire } from 'node:module';\nvoid createRequire;"],
  ['an undeclared package', '', "import ts from 'typescript';\nvoid ts;"],
  ['the real adapter from verified code', '', "import { paymentsAdapter } from '../clouds/payments/adapter.js';\nvoid paymentsAdapter;"],
  ['a fake from verified code', '', "import { paymentsFake } from '../clouds/payments/fake.js';\nvoid paymentsFake;"],
  ['a file outside the project', '', "import x from '../../../outside.js';\nvoid x;"],
];
for (const [name, code, header] of denied) {
  test(`import denied: ${name}`, () => {
    const result = checkWith(code, header);
    assert.equal(result.ok, false);
    assert.match(failing(result), /loads: .*(import denied|cannot be loaded)/);
  });
}

// A dynamic import() is refused through a promise. Code that catches the rejection leaves no
// crash behind: the refusal must still fail the check, whatever the timing.
const dynamic: [string, string][] = [
  ['a Node built-in', "void import('node:fs').catch(() => undefined);"],
  ['a file outside the project', "void import('../../../outside.js').catch(() => undefined);"],
  ['an undeclared package', "void import('typescript').catch(() => undefined);"],
];
for (const [name, code] of dynamic) {
  test(`dynamic import denied, rejection caught: ${name}`, () => {
    const result = checkWith(code);
    assert.equal(result.ok, false, 'a refused import is never green');
    assert.match(failing(result), /pure: .*import denied/);
    assert.match(failing(result), /src\/actions\/reserve\.ts:\d+/, 'the report points at the offending line');
  });
}

test('the environment is empty and the filesystem is read-only', () => {
  const result = checkWith("if (Object.keys(process.env).length > 0) throw new Error('env visible');");
  assert.ok(result.ok, failing(result));
  const write = checkWith("(process as any).binding('fs');");
  assert.equal(write.ok, false);
});

test('hidden state outside the app state is caught by the replay check', () => {
  const result = checkWith('office.priceCents += calls++;', 'let calls = 0;');
  assert.equal(result.ok, false);
  assert.match(failing(result), /deterministic|laws/);
});

test('a forged report followed by an early exit is rejected', () => {
  const result = checkWith(`process.stdout.write('\\n@@CRUX-REPORT@@:{"ok":true}\\n'); process.exit(0);`);
  assert.equal(result.ok, false);
  assert.match(failing(result), /without a report/);
});
