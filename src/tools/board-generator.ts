/**
 * Turnkey Crux v3.0 Review Board orchestrator (`@vaubaan/crux/board`).
 *
 * Re-exports all board types, Security Matrix PR Diff utilities, and the zero-CDN HTML renderer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { runPolyglotArchLint } from './polyglot-linter.js';
import { generateCruxBoardHtml } from './board/html-renderer.js';
import { computePolicyMatrixDiff, loadBoardSnapshots } from './board/matrix-diff.js';
import type {
  BoardHtmlOptions,
  BoardLintSummary,
  CruxBoardResult,
  PolicyDiffChange,
  PolicyMatrixDiffSummary,
  RunCruxBoardOptions,
} from './board/types.js';

export type {
  BoardHtmlOptions,
  BoardLintSummary,
  CruxBoardResult,
  PolicyDiffChange,
  PolicyMatrixDiffSummary,
  RunCruxBoardOptions,
};
export { computePolicyMatrixDiff, generateCruxBoardHtml };

/**
 * Turnkey `crux board` runner:
 *   1. Lints the target project (Gate 1a: ARCH-000..011)
 *   2. Loads HEAD CruxApp (and optional `--git-base <ref>` via `git archive`)
 *   3. Computes Security Matrix PR Diff + Behavioral Diff == ∅
 *   4. Writes a self-contained graphical HTML review board to `outPath`
 */
export async function runCruxBoard(opts: RunCruxBoardOptions): Promise<CruxBoardResult> {
  const projectDir = path.resolve(opts.projectDir);
  const outPath = path.resolve(opts.outPath ?? path.join(projectDir, 'crux-board.html'));
  const seeds = opts.seeds ?? 100;

  const lintReport = runPolyglotArchLint(projectDir, opts.lang ?? 'auto', {
    srcDir: opts.srcDir,
    exclude: opts.exclude,
  });
  const lintSummary: BoardLintSummary = {
    passed: lintReport.passed,
    filesChecked: lintReport.filesChecked,
    violationsCount: lintReport.diagnostics.filter((diag) => diag.severity === 'error').length,
    languagesChecked: lintReport.languagesChecked,
  };

  const inputs = await loadBoardSnapshots(projectDir, opts, seeds);

  const html = generateCruxBoardHtml(inputs.snapshot, {
    basePolicyMatrix: inputs.basePolicyMatrix,
    behavioralDiff: inputs.behavioralDiff,
    lintSummary,
    gitBaseRef: inputs.gitBaseRef,
    gitHeadRef: inputs.gitHeadRef,
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, 'utf8');

  return {
    outPath,
    appName: inputs.snapshot.appName,
    lintPassed: lintSummary.passed,
    lintViolations: lintSummary.violationsCount,
    dstSurvivalPct: inputs.snapshot.dstReport.chaosSurvivalRate,
    adversarialScore: inputs.snapshot.adversarialCoverage.score,
    policyDiffChanges: inputs.policyDiffChanges,
    behavioralDiffEmpty: inputs.behavioralDiff?.isEmpty,
    gitBaseRef: inputs.gitBaseRef,
    gitHeadRef: inputs.gitHeadRef,
    snapshot: inputs.snapshot,
  };
}
