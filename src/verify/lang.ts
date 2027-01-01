/** Which language a project is written in. It follows from the simulation entry. */
import type { CruxConfig } from './zones.js';

export type Lang = 'ts' | 'python' | 'rust';

/** All the apps of a project are in one language (`parseConfig` checks it): the first one says which. */
export function languageOf(config: CruxConfig): Lang {
  const sim = config.apps[0]!.sim;
  if (sim.endsWith('.py')) return 'python';
  if (sim.endsWith('.rs')) return 'rust';
  return 'ts';
}

export const SOURCE_EXTENSION: Record<Lang, RegExp> = {
  ts: /\.[cm]?[jt]s$/,
  python: /\.py$/,
  rust: /\.rs$/,
};
