/** Messages exchanged between the trusted orchestrator and the sandboxed runner. */
import type { PolicyMatrix } from '../core/kernel.js';
import type { Failure, SimResult } from '../sim/engine.js';
import type { AppEntry, CruxConfig } from './zones.js';

export interface RunnerJob {
  readonly root: string;
  readonly config: CruxConfig;
  /** The app this sandbox measures: one of `config.apps`. */
  readonly app: AppEntry;
  readonly mutation: boolean;
  /** Random token echoed with the report, so simulated code cannot forge one. */
  readonly nonce?: string;
  /** Python projects: absolute path of the interpreter. */
  readonly python?: string;
  /** Rust projects: what the build step produced. */
  readonly rust?: {
    readonly wasm: string;
    readonly registry: { statements: unknown[]; mutants: unknown[] };
    readonly orphans: unknown[];
    readonly purity: { what: string; file: string; line: number }[];
  };
}

export type MutantStatus = 'killed' | 'survived' | 'accepted' | 'inert' | 'unreached' | 'skipped';

export interface MutantReport {
  readonly id: number;
  /** Stable across line moves: hash of file, operator, source text and occurrence. */
  readonly fingerprint: string;
  readonly file: string;
  readonly line: number;
  readonly col: number;
  readonly op: string;
  readonly before: string;
  readonly change: string;
  readonly status: MutantStatus;
  /** Law (or `crux/no-crash`) that caught the mutant. */
  readonly killedBy?: string;
  /** For survivors: where behavior changed without any law objecting. */
  readonly witness?: { seed: number; step: number; original: string; mutated: string; differences: string[] };
}

export interface RunnerReport {
  readonly ok: boolean;
  readonly error?: { kind: string; message: string };
  readonly app?: {
    name: string;
    actions: { name: string; about: string }[];
    laws: { id: string; statement: string; when: string }[];
    clouds: { name: string; ops: readonly string[] }[];
  };
  readonly matrix?: PolicyMatrix;
  readonly sim?: {
    seeds: number;
    stepsRun: number;
    faults: Record<string, number>;
    /** Environment changes applied, per outside part. */
    environment?: Record<string, number>;
    lawEvals: Record<string, number>;
    actions: Record<string, { applied: number; denied: number }>;
    failures: Failure[];
    /** Final chained digest per seed. */
    digests: Record<number, string>;
    /** Step-by-step digests and descriptions, used to locate a divergence. */
    traces: SimResult['traces'];
  };
  readonly purity?: { what: string; file: string; line: number }[];
  readonly deterministic?: boolean;
  readonly coverage?: {
    statements: number;
    hit: number;
    /** file -> [line, endLine, hit] */
    files: Record<string, [number, number, number][]>;
  };
  readonly mutation?: {
    total: number;
    killed: number;
    survived: number;
    accepted: number;
    inert: number;
    unreached: number;
    skipped: number;
    /** killed / (killed + survived), or null when nothing was decided. */
    score: number | null;
    lawKills: Record<string, number>;
    mutants: MutantReport[];
  };
  readonly ms?: number;
}

export const SENTINEL = '@@CRUX-REPORT@@';
