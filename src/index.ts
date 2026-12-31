/** Public API of Crux. `./runtime.js` is also served alone, as `@vaubaan/crux/runtime`. */
export * from './runtime.js';
export { defineFake, defineSim, runSim, seededRng, BUILTIN_LAWS } from './sim/engine.js';
export type { Candidate, Change, Failure, FakeDef, SimDef, SimEvent, SimOptions, SimResult } from './sim/engine.js';
export { checkStore } from './sim/store-check.js';
export type { Prepare, StoreCheck, StoreCheckOptions, StoreIssue } from './sim/store-check.js';
