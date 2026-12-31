/**
 * Runtime-only entry point: `@vaubaan/crux/runtime`.
 *
 * The kernel, the production runtime and the types, without the simulation engine or
 * the verifier. It imports no Node module, so it bundles for Deno, edge functions and
 * browsers (esbuild `platform: "neutral"`). `tests/runtime-entry.test.ts` checks it.
 */
export * from './core/types.js';
export { canonical, dispatch, guard, mask, policyMatrix, MASKED } from './core/kernel.js';
export type { DispatchResult, PolicyMatrix } from './core/kernel.js';
export { createRuntime, memoryStore } from './core/runtime.js';
export type { Adapter, Answer, ReplyAnswer, Runtime, RuntimeOptions, Saved, Store } from './core/runtime.js';
