/**
 * Zones: every file belongs to exactly one, and the zone decides who must look at a change.
 * The mapping lives in `crux.config.json`, which is always read from the base branch.
 */
import fs from 'node:fs';
import path from 'node:path';

export type Zone = 'control' | 'spec' | 'sim' | 'edge' | 'pure' | 'docs' | 'unknown';
export type Route = 'auto' | 'review' | 'human';

/** One application of the project: its simulation, and the name its app must have. */
export interface AppEntry {
  /** Checked against the app the simulation loads. Absent when the config gives `sim` alone. */
  readonly name?: string;
  /** Module that default-exports the simulation (`defineSim`). */
  readonly sim: string;
}

export interface CruxConfig {
  readonly version: 1;
  /** The applications of the project, in the order they run. `sim` alone in the file means one. */
  readonly apps: readonly AppEntry[];
  readonly zones: Readonly<Record<Exclude<Zone, 'unknown'>, readonly string[]>>;
  readonly simulation: { readonly seeds: number; readonly steps: number; readonly faultRate: number };
  readonly mutation: { readonly seeds: number; readonly budgetMs: number };
  readonly gates: { readonly minScore: number; readonly minCoverage: number };
  readonly sandbox: { readonly allowPackages: readonly string[] };
  /** Surviving mutants a human looked at and accepted, by fingerprint. */
  readonly accept: readonly { readonly mutant: string; readonly why: string }[];
}

/** Zones are tested in this order; the first match wins. */
export const ZONE_ORDER: readonly Exclude<Zone, 'unknown'>[] = ['control', 'spec', 'sim', 'edge', 'pure', 'docs'];

export const ZONE_ROUTE: Readonly<Record<Zone, Route>> = {
  control: 'human',
  spec: 'human',
  unknown: 'human',
  sim: 'review',
  edge: 'review',
  pure: 'auto',
  docs: 'auto',
};

export const DEFAULT_CONFIG: CruxConfig = {
  version: 1,
  apps: [{ sim: 'src/sim.ts' }],
  zones: {
    control: [
      '.*', '.*/**', '**/AGENTS.md', '**/CLAUDE.md', 'CODEOWNERS', 'crux.config.json',
      '**/package.json', '**/package-lock.json', '**/pnpm-lock.yaml', '**/yarn.lock', '**/tsconfig*.json',
      '**/pyproject.toml', '**/requirements*.txt', '**/uv.lock', '**/poetry.lock', '**/setup.py', '**/setup.cfg',
      '**/Cargo.toml', '**/Cargo.lock', '**/build.rs', '**/rust-toolchain*',
      'Dockerfile*', 'Makefile', 'scripts/**',
    ],
    spec: ['src/laws/**', 'src/laws.*', 'src/policy.*', 'src/app.*', 'src/lib.rs', 'src/clouds/*/contract.*', 'src/clouds/mod.rs', 'src/clouds/*/mod.rs', 'src/platform/**'],
    sim: ['src/sim.*', 'src/sim/**', 'src/clouds/*/fake.*', 'tests/**', '**/*.test.ts', '**/test_*.py'],
    edge: ['src/clouds/*/adapter.*', 'src/surface/**', 'src/workers/**', 'src/main.*'],
    pure: ['src/actions/**', 'src/domain/**'],
    docs: ['docs/**', '**/*.md', 'LICENSE'],
  },
  simulation: { seeds: 150, steps: 24, faultRate: 0.3 },
  mutation: { seeds: 40, budgetMs: 60_000 },
  gates: { minScore: 0.6, minCoverage: 0.8 },
  sandbox: { allowPackages: [] },
  accept: [],
};

function globToRegExp(glob: string): RegExp {
  let out = '^';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`${out}$`);
}

const globCache = new Map<string, RegExp>();

export function matches(glob: string, file: string): boolean {
  let re = globCache.get(glob);
  if (!re) {
    re = globToRegExp(glob);
    globCache.set(glob, re);
  }
  return re.test(file);
}

export function normalize(file: string): string {
  return file.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function classify(config: CruxConfig, file: string): Zone {
  const norm = normalize(file);
  for (const zone of ZONE_ORDER) {
    if (config.zones[zone].some((glob) => matches(glob, norm))) return zone;
  }
  return 'unknown';
}

export function strictest(routes: readonly Route[]): Route {
  if (routes.includes('human')) return 'human';
  if (routes.includes('review')) return 'review';
  return 'auto';
}

/** The language a simulation entry is written in, from its extension. */
function languageOfEntry(sim: string): 'ts' | 'python' | 'rust' {
  if (sim.endsWith('.py')) return 'python';
  if (sim.endsWith('.rs')) return 'rust';
  return 'ts';
}

/** `apps`, or `sim` alone (one app), checked: names unique, one language, Python sims in one folder. */
function parseApps(raw: { sim?: unknown; apps?: unknown }): AppEntry[] {
  const fail = (why: string): never => {
    throw new Error(`crux.config.json: ${why}`);
  };
  if (raw.apps === undefined) {
    if (raw.sim !== undefined && typeof raw.sim !== 'string') fail('"sim" must be a path.');
    return [{ sim: (raw.sim as string | undefined) ?? DEFAULT_CONFIG.apps[0]!.sim }];
  }
  if (raw.sim !== undefined) fail('give "apps" or "sim", not both.');
  if (!Array.isArray(raw.apps) || raw.apps.length === 0) fail('"apps" must be a non-empty list of { "name", "sim" }.');
  const apps = (raw.apps as unknown[]).map((entry, i) => {
    const { name, sim } = (entry ?? {}) as { name?: unknown; sim?: unknown };
    if (typeof name !== 'string' || name === '') fail(`apps[${i}].name must be the name of the app.`);
    if (typeof sim !== 'string' || sim === '') fail(`apps[${i}].sim must be the path of its simulation.`);
    return { name: name as string, sim: sim as string };
  });
  const names = apps.map((app) => app.name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice !== undefined) fail(`the app "${twice}" is listed twice in "apps".`);
  const languages = new Set(apps.map((app) => languageOfEntry(app.sim)));
  if (languages.size > 1) fail('the apps of a project are written in one language: "apps" mixes ' + [...languages].join(' and ') + '.');
  if (languages.has('python')) {
    const folders = new Set(apps.map((app) => path.posix.dirname(normalize(app.sim))));
    if (folders.size > 1) fail('the Python simulations of a project sit in one folder, the import root: ' + [...folders].join(', ') + '.');
  }
  return apps;
}

export function parseConfig(text: string): CruxConfig {
  const raw = JSON.parse(text) as Partial<Omit<CruxConfig, 'apps'>> & { sim?: unknown; apps?: unknown };
  if (raw.version !== 1) throw new Error('crux.config.json: "version" must be 1.');
  const zones = { ...DEFAULT_CONFIG.zones, ...(raw.zones ?? {}) };
  for (const zone of ZONE_ORDER) {
    if (!Array.isArray(zones[zone])) throw new Error(`crux.config.json: zones.${zone} must be a list of globs.`);
  }
  const config: CruxConfig = {
    version: 1,
    apps: parseApps(raw),
    zones,
    simulation: { ...DEFAULT_CONFIG.simulation, ...(raw.simulation ?? {}) },
    mutation: { ...DEFAULT_CONFIG.mutation, ...(raw.mutation ?? {}) },
    gates: { ...DEFAULT_CONFIG.gates, ...(raw.gates ?? {}) },
    sandbox: { ...DEFAULT_CONFIG.sandbox, ...(raw.sandbox ?? {}) },
    accept: raw.accept ?? [],
  };
  const positive = (value: number, name: string): void => {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`crux.config.json: ${name} must be a positive number.`);
  };
  positive(config.simulation.seeds, 'simulation.seeds');
  positive(config.simulation.steps, 'simulation.steps');
  positive(config.mutation.seeds, 'mutation.seeds');
  positive(config.mutation.budgetMs, 'mutation.budgetMs');
  return config;
}

export function loadConfig(projectDir: string): CruxConfig {
  const file = path.join(projectDir, 'crux.config.json');
  if (!fs.existsSync(file)) {
    throw new Error(`No crux.config.json in ${projectDir}. Run "crux init" or add one.`);
  }
  return parseConfig(fs.readFileSync(file, 'utf8'));
}
