/**
 * Security Matrix PR Diff computation and Git-base snapshot loader for `crux board`.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { PolicyMatrix } from '../../core/runtime.js';
import { computeBehavioralDiff } from '../dst-engine.js';
import { loadTsCruxApp, maybeBuildProject, withGitBaseArchive } from '../git-diff-runner.js';
import type {
  BoardGitInputs,
  PolicyDiffChange,
  PolicyMatrixDiffSummary,
  RunCruxBoardOptions,
} from './types.js';

/** Indexes every `(action, actorId)` cell in a PolicyMatrix for O(1) diff lookups. */
export function indexPolicyMatrix(
  matrix: PolicyMatrix,
): Map<string, { effect: 'permit' | 'forbid'; reason: string }> {
  const index = new Map<string, { effect: 'permit' | 'forbid'; reason: string }>();
  for (const row of matrix.rows) {
    for (const cell of row.cells) {
      index.set(`${row.action}::${cell.actorId}`, {
        effect: cell.effect,
        reason: cell.reason,
      });
    }
  }
  return index;
}

/**
 * Computes cell-by-cell Security Matrix differences between a base ref and HEAD,
 * classifying transitions as `hardened` (FORBID <- PERMIT) or `widened` (PERMIT <- FORBID).
 */
export function computePolicyMatrixDiff(
  base: PolicyMatrix,
  head: PolicyMatrix,
): PolicyMatrixDiffSummary {
  const baseIndex = indexPolicyMatrix(base);
  const changes: PolicyDiffChange[] = [];

  for (const row of head.rows) {
    for (const cell of row.cells) {
      const prev = baseIndex.get(`${row.action}::${cell.actorId}`);
      if (prev && prev.effect !== cell.effect) {
        const direction =
          prev.effect === 'permit' && cell.effect === 'forbid' ? 'hardened' : 'widened';
        changes.push({
          action: row.action,
          actorId: cell.actorId,
          baseEffect: prev.effect,
          headEffect: cell.effect,
          baseReason: prev.reason,
          headReason: cell.reason,
          direction,
        });
      }
    }
  }

  return {
    changes,
    totalChanges: changes.length,
    hardenedCount: changes.filter((change) => change.direction === 'hardened').length,
    widenedCount: changes.filter((change) => change.direction === 'widened').length,
  };
}

/**
 * Loads HEAD (and optional `--git-base` archive) CruxApp instances,
 * computing Policy Matrix diff and Gate 3a Behavioral Diff when `gitBase` is given.
 */
export async function loadBoardSnapshots(
  projectDir: string,
  opts: RunCruxBoardOptions,
  seeds: number,
): Promise<BoardGitInputs> {
  if (!opts.gitBase) {
    const resolvedApp = path.isAbsolute(opts.appPath)
      ? opts.appPath
      : path.resolve(projectDir, opts.appPath);
    if (!fs.existsSync(resolvedApp)) {
      maybeBuildProject(projectDir, projectDir, opts.appPath, opts.buildCmd);
    }
    const headApp = await loadTsCruxApp(resolvedApp);
    return {
      snapshot: headApp.exportBoardSnapshot({ seeds }),
      policyDiffChanges: 0,
    };
  }

  const gitBase = opts.gitBase;
  return withGitBaseArchive(
    {
      projectDir,
      baseRef: gitBase,
      targetRelPath: opts.appPath,
      buildCmd: opts.buildCmd,
    },
    async (ctx) => {
      const baseApp = await loadTsCruxApp(ctx.baseTargetPath);
      const headApp = await loadTsCruxApp(ctx.headTargetPath);
      const snapshot = headApp.exportBoardSnapshot({ seeds });
      const basePolicyMatrix = baseApp.evaluatePolicyMatrix(snapshot.targetOrgId);
      const behavioralDiff = computeBehavioralDiff(
        baseApp.toSimulatableSystem(),
        headApp.toSimulatableSystem(),
        { maxDepth: opts.depth ?? 3, maxStates: opts.maxStates ?? 60 },
      );
      const policyDiff = computePolicyMatrixDiff(basePolicyMatrix, snapshot.policyMatrix);

      return {
        snapshot,
        basePolicyMatrix,
        behavioralDiff,
        gitBaseRef: `${gitBase} (${ctx.baseCommit})`,
        gitHeadRef: ctx.headRef,
        policyDiffChanges: policyDiff.totalChanges,
      };
    },
  );
}
