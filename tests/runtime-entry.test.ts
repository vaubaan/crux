import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// dist/tests/ -> dist/src/
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

const bundle = (entry: string) =>
  build({ entryPoints: [path.join(src, entry)], bundle: true, platform: 'neutral', format: 'esm', write: false, logLevel: 'silent' });

test('@vaubaan/crux/runtime bundles for the edge: platform neutral, no node:* external', async () => {
  const result = await bundle('runtime.js');
  const code = result.outputFiles[0]!.text;
  assert.doesNotMatch(code, /node:/);
  // The bundle works on its own: a command goes through the kernel and the runtime.
  const crux = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as typeof import('../src/runtime.js');
  const app = crux.defineApp<{ n: number }>({
    name: 'count',
    tenant: 't',
    init: () => ({ n: 0 }),
    policy: () => ({ allow: true, reason: 'ok' }),
    personas: {},
    clouds: [],
    laws: [],
    actions: [crux.defineAction({ name: 'add', about: 'add one', run: (state) => ({ state: { n: state.n + 1 }, outcome: 'added', output: state.n + 1 }) })],
  });
  const runtime = crux.createRuntime(app, { adapters: {}, store: crux.memoryStore() });
  const answer = await runtime.dispatch({ action: 'add', who: { kind: 'user', id: 'u', tenant: 't' } });
  assert.deepEqual(answer, { outcome: 'added', denied: false, output: 1 });
  assert.equal(crux.canonical({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('the main entry still needs Node: the runtime entry is the one to bundle', async () => {
  await assert.rejects(bundle('index.js'), /node:crypto/);
});
