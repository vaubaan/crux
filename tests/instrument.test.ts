import assert from 'node:assert/strict';
import test from 'node:test';
import { createCx, instrument, type Registry } from '../src/verify/instrument.js';

const SOURCE = `
export function seats(taken: number, capacity: number): string {
  const list: number[] = [1, 2];
  let total = 0;
  for (const item of list) { total += item; }
  [total] = [total];
  if (taken >= capacity) return 'full';
  return taken + 1 < capacity && !false ? 'many' : 'last:' + total;
}`;

async function load(mutate: boolean) {
  const registry: Registry = { statements: [], mutants: [] };
  const code = instrument(SOURCE, { file: 'src/domain/seats.ts', cover: true, mutate }, registry);
  const cx = createCx();
  (globalThis as Record<string, unknown>).__cx = cx;
  const mod = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)) as { seats: (a: number, b: number) => string };
  return { registry, cx, seats: mod.seats };
}

test('instrumented code behaves like the original while no mutant is active', async () => {
  const { seats, registry, cx } = await load(true);
  assert.equal(seats(2, 2), 'full');
  assert.equal(seats(0, 2), 'many');
  assert.equal(seats(1, 2), 'last:3');
  assert.ok(registry.statements.length >= 6);
  assert.ok(registry.statements.every((s) => cx.c[s.id] === 1), 'every statement was recorded as run');
});

test('each mutant can be switched on, and several of them change the result', async () => {
  const { seats, registry, cx } = await load(true);
  const families = new Set(registry.mutants.map((m) => m.op));
  for (const family of ['boundary', 'negated', 'guard', 'logic', 'arithmetic', 'constant', 'list-emptied', 'negation-removed', 'boolean-flipped']) {
    assert.ok(families.has(family), `missing operator family ${family}`);
  }
  const original = [seats(2, 2), seats(0, 2), seats(1, 2)].join();
  let changed = 0;
  for (const mutant of registry.mutants) {
    cx.m = mutant.id;
    cx.left = 1000;
    let now: string;
    try {
      now = [seats(2, 2), seats(0, 2), seats(1, 2)].join();
    } catch {
      now = 'threw';
    }
    if (now !== original) changed++;
  }
  cx.m = -1;
  assert.ok(changed >= registry.mutants.length / 2, `${changed}/${registry.mutants.length} mutants changed the result`);
  assert.equal([seats(2, 2), seats(0, 2), seats(1, 2)].join(), original);
});

test('loops carry a budget so a mutant cannot hang the run', async () => {
  const { seats, cx } = await load(false);
  cx.left = 1;
  assert.throws(() => seats(0, 2), /loop budget/);
});
