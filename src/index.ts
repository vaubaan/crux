/** Public API of Crux. */
export * from './core/types.js';
export { canonical, dispatch, guard, mask, policyMatrix, MASKED } from './core/kernel.js';
export type { DispatchResult, PolicyMatrix } from './core/kernel.js';
export { createRuntime, memoryStore } from './core/runtime.js';
export type { Adapter, Answer, ReplyAnswer, Runtime, RuntimeOptions, Saved, Store } from './core/runtime.js';
export { defineFake, defineSim, runSim, seededRng, BUILTIN_LAWS } from './sim/engine.js';
export type { Candidate, Failure, FakeDef, SimDef, SimEvent, SimOptions, SimResult } from './sim/engine.js';
export { checkStore } from './sim/store-check.js';
export type { StoreCheck, StoreIssue } from './sim/store-check.js';
