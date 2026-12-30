/**
 * Shared types for the Crux v3.0 Graphical Review Board and Security Matrix PR Diff.
 */
import type { CruxBoardSnapshot, PolicyMatrix } from '../../core/runtime.js';
import type { BehavioralDiffReport } from '../dst-engine.js';

export interface PolicyDiffChange {
  readonly action: string;
  readonly actorId: string;
  readonly baseEffect: 'permit' | 'forbid';
  readonly headEffect: 'permit' | 'forbid';
  readonly baseReason: string;
  readonly headReason: string;
  readonly direction: 'hardened' | 'widened';
}

export interface PolicyMatrixDiffSummary {
  readonly changes: readonly PolicyDiffChange[];
  readonly totalChanges: number;
  readonly hardenedCount: number;
  readonly widenedCount: number;
}

export interface BoardLintSummary {
  readonly passed: boolean;
  readonly filesChecked: number;
  readonly violationsCount: number;
  readonly languagesChecked?: readonly string[];
}

export interface BoardHtmlOptions {
  readonly basePolicyMatrix?: PolicyMatrix;
  readonly behavioralDiff?: BehavioralDiffReport;
  readonly lintSummary?: BoardLintSummary;
  readonly gitBaseRef?: string;
  readonly gitHeadRef?: string;
}

export interface RunCruxBoardOptions {
  readonly projectDir: string;
  readonly appPath: string;
  readonly gitBase?: string;
  readonly buildCmd?: string;
  readonly outPath?: string;
  readonly seeds?: number;
  readonly depth?: number;
  readonly maxStates?: number;
  readonly srcDir?: string;
  readonly exclude?: readonly string[];
  readonly lang?: 'auto' | 'ts' | 'python' | 'rust';
}

export interface CruxBoardResult {
  readonly outPath: string;
  readonly appName: string;
  readonly lintPassed: boolean;
  readonly lintViolations: number;
  readonly dstSurvivalPct: number;
  readonly adversarialScore: number;
  readonly policyDiffChanges: number;
  readonly behavioralDiffEmpty?: boolean;
  readonly gitBaseRef?: string;
  readonly gitHeadRef?: string;
  readonly snapshot: CruxBoardSnapshot;
}

export interface BoardGitInputs {
  readonly snapshot: CruxBoardSnapshot;
  readonly basePolicyMatrix?: PolicyMatrix;
  readonly behavioralDiff?: BehavioralDiffReport;
  readonly gitBaseRef?: string;
  readonly gitHeadRef?: string;
  readonly policyDiffChanges: number;
}
