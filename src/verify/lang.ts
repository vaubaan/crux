/** Which language a project is written in. It follows from the simulation entry. */
import type { CruxConfig } from './zones.js';

export type Lang = 'ts' | 'python' | 'rust';

export function languageOf(config: CruxConfig): Lang {
  if (config.sim.endsWith('.py')) return 'python';
  if (config.sim.endsWith('.rs')) return 'rust';
  return 'ts';
}

export const SOURCE_EXTENSION: Record<Lang, RegExp> = {
  ts: /\.[cm]?[jt]s$/,
  python: /\.py$/,
  rust: /\.rs$/,
};
