/**
 * Turnkey all-in-one CI runner (`npx crux ci`, exported as `@vaubaan/crux/ci`).
 *
 * Replaces 80 lines of fragile GitHub Actions bash/sed boilerplate with ONE single command
 * that works identically in GitHub Actions, GitLab CI, and locally before pushing:
 *   1. Safety Guardrails (ARCH-000..011)
 *   2. PR Category Lock (auto-reads $GITHUB_EVENT_PATH on pull requests)
 *   3. Fast In-Memory Chaos Stress Test + 4/4 Adversarial Security Audit
 *   4. Cross-Commit Behavioral Diff (auto-runs on [REFACTOR] PRs)
 *   5. Visual Review Board HTML (crux-board.html) + GitHub Step Summary
 *   6. Optional Zero-Drift Auto-Merge (--auto-merge-refactor)
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { auditAdversarialCoverage } from './adversarial.js';
import { runCruxBoard } from './board-generator.js';
import { runDstVerification } from './dst-engine.js';
import {
  loadTsCruxApp,
  loadTsHarnessSystem,
  runGitBehavioralDiff,
} from './git-diff-runner.js';
import {
  runPolyglotArchLint,
  type PolyglotLintReport,
  type SupportedLang,
} from './polyglot-linter.js';
import { checkPrContract, type PrContractResult, type PrType } from './pr-contract.js';

const VALID_PR_PREFIX_RE = /^\[(LAW|PLATFORM|IMPL|REFACTOR|WIDGET)\]/;

export interface GithubPrContext {
  readonly isPullRequest: boolean;
  readonly title?: string;
  readonly number?: number;
  readonly baseRef?: string;
}

export interface RunCruxCiOptions {
  readonly projectDir: string;
  readonly srcDir?: string;
  readonly exclude?: readonly string[];
  readonly lang?: SupportedLang | 'auto';
  readonly allowCliMain?: boolean;
  readonly appPath?: string;
  readonly harnessPath?: string;
  readonly buildCmd?: string;
  readonly gitBase?: string;
  readonly prTitle?: string;
  readonly prType?: PrType;
  readonly prNumber?: number;
  readonly changedFiles?: readonly string[];
  readonly seeds?: number;
  readonly boardOut?: string;
  readonly skipBoard?: boolean;
  readonly requireEmptyDiff?: boolean;
  readonly autoMergeRefactor?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface CiStepStatus {
  readonly name: string;
  readonly status: 'pass' | 'fail' | 'skipped';
  readonly durationMs: number;
  readonly detail: string;
}

export interface CruxCiReport {
  readonly passed: boolean;
  readonly projectDir: string;
  readonly prType?: PrType;
  readonly prNumber?: number;
  readonly baseRef?: string;
  readonly steps: readonly CiStepStatus[];
  readonly lintReport?: PolyglotLintReport;
  readonly prContract?: PrContractResult;
  readonly dstSurvivalPct?: number;
  readonly adversarialScore?: number;
  readonly behavioralDiffEmpty?: boolean;
  readonly boardOutPath?: string;
  readonly autoMergeTriggered: boolean;
  readonly errors: readonly string[];
}

/** Parses `[LAW]`, `[PLATFORM]`, `[IMPL]`, `[REFACTOR]`, or `[WIDGET]` from a PR title. */
export function parsePrTypeFromTitle(title: string): PrType | undefined {
  const match = VALID_PR_PREFIX_RE.exec(title.trim());
  return match ? (match[1] as PrType) : undefined;
}

/** Reads pull-request metadata automatically from GitHub Actions environment variables. */
export function readGithubPrContext(env: NodeJS.ProcessEnv = process.env): GithubPrContext {
  const eventName = env.GITHUB_EVENT_NAME ?? '';
  const eventPath = env.GITHUB_EVENT_PATH;
  const isPullRequest = eventName === 'pull_request' || eventName === 'pull_request_target';

  if (eventPath && fs.existsSync(eventPath)) {
    try {
      const payload = JSON.parse(fs.readFileSync(eventPath, 'utf8')) as {
        pull_request?: { title?: string; number?: number; base?: { ref?: string } };
      };
      if (payload.pull_request) {
        return {
          isPullRequest: true,
          title: payload.pull_request.title,
          number: payload.pull_request.number,
          baseRef: payload.pull_request.base?.ref ?? env.GITHUB_BASE_REF,
        };
      }
    } catch {
      // Fall back to plain env variables below.
    }
  }

  return {
    isPullRequest,
    baseRef: env.GITHUB_BASE_REF || undefined,
  };
}

function gitRefExists(projectDir: string, ref: string): boolean {
  const res = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], {
    cwd: projectDir,
    encoding: 'utf8',
  });
  return res.status === 0;
}

function resolveBaseRef(
  projectDir: string,
  explicitBase: string | undefined,
  prContext: GithubPrContext,
): string | undefined {
  if (explicitBase) return explicitBase;
  const candidates: string[] = [];
  if (prContext.baseRef) {
    candidates.push(`origin/${prContext.baseRef}`, prContext.baseRef);
  }
  candidates.push('origin/main', 'main', 'origin/master', 'master');
  return candidates.find((ref) => gitRefExists(projectDir, ref));
}

function detectChangedFiles(projectDir: string, baseRef: string): string[] {
  const res = spawnSync('git', ['diff', '--name-only', `${baseRef}...HEAD`], {
    cwd: projectDir,
    encoding: 'utf8',
  });
  if (res.status !== 0) return [];
  return (res.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function autoDetectAppPath(projectDir: string, srcDir: string): string | undefined {
  const cleanSrc = srcDir.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const candidates = [
    path.join('dist', cleanSrc, 'app.js'),
    path.join('dist', 'src', 'app.js'),
    path.join('dist', 'app.js'),
  ];
  return candidates.find((rel) => fs.existsSync(path.resolve(projectDir, rel)));
}

function formatStepSummaryMarkdown(report: CruxCiReport): string {
  const icon = (st: CiStepStatus['status']): string =>
    st === 'pass' ? 'PASS' : st === 'fail' ? 'FAIL' : 'SKIP';
  const lines = [
    `## Crux CI — ${report.passed ? 'PASS' : 'FAIL'}`,
    '',
    '| Gate | Status | Time | Detail |',
    '|---|---:|---:|---|',
    ...report.steps.map(
      (s) => `| ${s.name} | **${icon(s.status)}** | ${s.durationMs} ms | ${s.detail} |`,
    ),
  ];
  if (report.boardOutPath) {
    lines.push('', `Visual Review Board generated at \`${path.basename(report.boardOutPath)}\`.`);
  }
  if (report.autoMergeTriggered) {
    lines.push('', 'Zero-drift `[REFACTOR]` auto-merge requested via `gh pr merge --auto`.');
  }
  return `${lines.join('\n')}\n`;
}

function writeGithubStepSummary(env: NodeJS.ProcessEnv, report: CruxCiReport): void {
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  try {
    fs.appendFileSync(summaryPath, formatStepSummaryMarkdown(report), 'utf8');
  } catch {
    // Non-fatal: stdout already contains the full CI report.
  }
}

/**
 * Executes the complete fast Crux CI pipeline in one call.
 */
export async function runCruxCi(opts: RunCruxCiOptions): Promise<CruxCiReport> {
  const env = opts.env ?? process.env;
  const projectDir = path.resolve(opts.projectDir);
  const srcDir = opts.srcDir ?? 'src';
  const lang = opts.lang ?? 'auto';
  const seeds = opts.seeds ?? 200;
  const buildCmd = opts.buildCmd ?? 'npm run build';
  const steps: CiStepStatus[] = [];
  const errors: string[] = [];

  const prContext = readGithubPrContext(env);
  const prTitle = opts.prTitle ?? prContext.title;
  const prNumber = opts.prNumber ?? prContext.number;
  const baseRef = resolveBaseRef(projectDir, opts.gitBase, prContext);
  const isPrContext = Boolean(opts.prType || opts.prTitle || prContext.isPullRequest);

  // Step 1 — 12 Automated Safety Guardrails (ARCH-000..011)
  const tLint = Date.now();
  const lintReport = runPolyglotArchLint(projectDir, lang, {
    srcDir,
    exclude: opts.exclude,
    allowCliMain: opts.allowCliMain,
  });
  const lintErrCount = lintReport.diagnostics.filter((d) => d.severity === 'error').length;
  steps.push({
    name: '1. Safety Guardrails (ARCH-000..011)',
    status: lintReport.passed ? 'pass' : 'fail',
    durationMs: Date.now() - tLint,
    detail: `${lintReport.filesChecked} file(s), ${lintErrCount} violation(s)`,
  });
  if (!lintReport.passed) {
    errors.push(
      ...lintReport.diagnostics.map((d) => `${d.file}:${d.line} [${d.rule}] ${d.message}`),
    );
  }

  // Step 2 — PR Category Lock (Anti-Reward-Hacking)
  let resolvedPrType = opts.prType;
  let prContract: PrContractResult | undefined;
  const tPr = Date.now();
  if (isPrContext) {
    if (!resolvedPrType && prTitle) {
      resolvedPrType = parsePrTypeFromTitle(prTitle);
    }
    if (!resolvedPrType) {
      const msg =
        'PR title must start with [LAW], [PLATFORM], [IMPL], [REFACTOR], or [WIDGET] ' +
        `(got: "${prTitle ?? ''}").`;
      errors.push(msg);
      steps.push({
        name: '2. PR Category Lock (crux pr-check)',
        status: 'fail',
        durationMs: Date.now() - tPr,
        detail: msg,
      });
    } else {
      const changed =
        opts.changedFiles !== undefined
          ? [...opts.changedFiles]
          : baseRef
            ? detectChangedFiles(projectDir, baseRef)
            : [];
      prContract = checkPrContract(resolvedPrType, changed, { srcDir });
      steps.push({
        name: '2. PR Category Lock (crux pr-check)',
        status: prContract.passed ? 'pass' : 'fail',
        durationMs: Date.now() - tPr,
        detail: `[${resolvedPrType}] across ${changed.length} changed file(s)`,
      });
      if (!prContract.passed) {
        errors.push(...prContract.violations);
      }
    }
  } else {
    steps.push({
      name: '2. PR Category Lock (crux pr-check)',
      status: 'skipped',
      durationMs: 0,
      detail: 'Not a pull request (pass --pr-title to test locally)',
    });
  }

  // Resolve app / harness target for Steps 3, 4, and 5
  const resolvedAppRel = opts.appPath ?? (opts.harnessPath ? undefined : autoDetectAppPath(projectDir, srcDir));
  const resolvedAppAbs = resolvedAppRel ? path.resolve(projectDir, resolvedAppRel) : undefined;
  const resolvedHarnessAbs = opts.harnessPath ? path.resolve(projectDir, opts.harnessPath) : undefined;

  // Step 3 — Fast In-Memory Chaos Stress Test + 4/4 Adversarial Audit
  let dstSurvivalPct: number | undefined;
  let adversarialScore: number | undefined;
  const tDst = Date.now();
  if (resolvedAppAbs || resolvedHarnessAbs) {
    try {
      if (resolvedAppAbs) {
        const app = await loadTsCruxApp(resolvedAppAbs);
        const verifyReport = app.verify({ seeds });
        dstSurvivalPct = verifyReport.dstReport.chaosSurvivalRate;
        adversarialScore = verifyReport.adversarialCoverage.score;
        const ok = verifyReport.passed;
        steps.push({
          name: '3. Chaos Stress Test & 4/4 Attack Audit',
          status: ok ? 'pass' : 'fail',
          durationMs: Date.now() - tDst,
          detail: `${seeds} seeds · ${dstSurvivalPct}% survival · ${adversarialScore}% adversarial`,
        });
        if (!verifyReport.dstReport.passed) {
          const fail = verifyReport.dstReport.firstFailure;
          errors.push(
            `Chaos DST failed on seed=${fail?.seed}: [${fail?.lawName}] ${fail?.reason}`,
          );
        }
        if (!verifyReport.adversarialCoverage.passed) {
          errors.push(
            `Adversarial coverage missing: ${verifyReport.adversarialCoverage.missing.join(', ')}`,
          );
        }
      } else if (resolvedHarnessAbs) {
        const system = await loadTsHarnessSystem(resolvedHarnessAbs);
        const dstReport = runDstVerification(system, { seeds });
        const generated = system.generateActions(system.initWorld()) as readonly {
          principal?: import('../core/types.js').Principal;
        }[];
        const adv = auditAdversarialCoverage(generated, 'orgA');
        dstSurvivalPct = dstReport.chaosSurvivalRate;
        adversarialScore = adv.score;
        const ok = dstReport.passed && adv.passed;
        steps.push({
          name: '3. Chaos Stress Test & 4/4 Attack Audit',
          status: ok ? 'pass' : 'fail',
          durationMs: Date.now() - tDst,
          detail: `${seeds} seeds · ${dstSurvivalPct}% survival · ${adversarialScore}% adversarial`,
        });
        if (!dstReport.passed) {
          const fail = dstReport.firstFailure;
          errors.push(
            `Chaos DST failed on seed=${fail?.seed}: [${fail?.lawName}] ${fail?.reason}`,
          );
        }
        if (!adv.passed) {
          errors.push(`Adversarial coverage missing: ${adv.missing.join(', ')}`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Chaos DST error: ${msg}`);
      steps.push({
        name: '3. Chaos Stress Test & 4/4 Attack Audit',
        status: 'fail',
        durationMs: Date.now() - tDst,
        detail: msg,
      });
    }
  } else {
    steps.push({
      name: '3. Chaos Stress Test & 4/4 Attack Audit',
      status: 'skipped',
      durationMs: 0,
      detail: 'No compiled app found (pass --app dist/src/app.js or --harness)',
    });
  }

  // Step 4 — Cross-Commit Behavioral Diff (auto on [REFACTOR] or --require-empty)
  let behavioralDiffEmpty: boolean | undefined;
  const diffRelPath = resolvedAppRel ?? opts.harnessPath;
  const shouldRunDiff = Boolean(
    (resolvedPrType === 'REFACTOR' || opts.requireEmptyDiff) && baseRef && diffRelPath,
  );
  const tDiff = Date.now();
  if (shouldRunDiff && baseRef && diffRelPath) {
    try {
      const diffRes = await runGitBehavioralDiff({
        projectDir,
        baseRef,
        harnessRelPath: diffRelPath,
        buildCmd,
      });
      behavioralDiffEmpty = diffRes.diff.isEmpty;
      steps.push({
        name: '4. Cross-Commit Behavioral Diff',
        status: behavioralDiffEmpty ? 'pass' : 'fail',
        durationMs: Date.now() - tDiff,
        detail:
          `${baseRef}..HEAD · added=${diffRes.diff.addedTransitions.length} ` +
          `removed=${diffRes.diff.removedTransitions.length}`,
      });
      if (!behavioralDiffEmpty) {
        errors.push(
          `Behavioral Diff is NOT empty vs ${baseRef} ` +
            '(fix the regression or reclassify PR prefix to [IMPL]).',
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Cross-commit diff error: ${msg}`);
      steps.push({
        name: '4. Cross-Commit Behavioral Diff',
        status: 'fail',
        durationMs: Date.now() - tDiff,
        detail: msg,
      });
    }
  } else {
    steps.push({
      name: '4. Cross-Commit Behavioral Diff',
      status: 'skipped',
      durationMs: 0,
      detail:
        resolvedPrType === 'REFACTOR'
          ? 'Skipped (no git base ref or --app/--harness available)'
          : 'Runs automatically on [REFACTOR] PRs or with --require-empty',
    });
  }

  // Step 5 — Visual Review Board (crux-board.html)
  let boardOutPath: string | undefined;
  const tBoard = Date.now();
  if (!opts.skipBoard && resolvedAppRel) {
    try {
      const outPath = path.resolve(projectDir, opts.boardOut ?? 'crux-board.html');
      const boardRes = await runCruxBoard({
        projectDir,
        appPath: resolvedAppRel,
        gitBase: isPrContext ? baseRef : undefined,
        buildCmd,
        outPath,
        seeds: Math.min(seeds, 100),
        srcDir,
        exclude: opts.exclude,
        lang,
      });
      boardOutPath = boardRes.outPath;
      steps.push({
        name: '5. Visual Review Board (crux-board.html)',
        status: 'pass',
        durationMs: Date.now() - tBoard,
        detail: `Wrote ${path.relative(projectDir, boardOutPath)} (policyDiff=${boardRes.policyDiffChanges})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Review board error: ${msg}`);
      steps.push({
        name: '5. Visual Review Board (crux-board.html)',
        status: 'fail',
        durationMs: Date.now() - tBoard,
        detail: msg,
      });
    }
  } else {
    steps.push({
      name: '5. Visual Review Board (crux-board.html)',
      status: 'skipped',
      durationMs: 0,
      detail: opts.skipBoard ? 'Disabled via --no-board' : 'No compiled --app found',
    });
  }

  // Step 6 — Optional Zero-Drift Auto-Merge for [REFACTOR] PRs
  let autoMergeTriggered = false;
  const allGatesPassed = errors.length === 0;
  if (
    allGatesPassed &&
    opts.autoMergeRefactor &&
    resolvedPrType === 'REFACTOR' &&
    behavioralDiffEmpty === true &&
    prNumber &&
    (env.GH_TOKEN || env.GITHUB_TOKEN)
  ) {
    const tMerge = Date.now();
    const ghRes = spawnSync('gh', ['pr', 'merge', '--auto', '--squash', String(prNumber)], {
      cwd: projectDir,
      encoding: 'utf8',
      env: { ...env, GH_TOKEN: env.GH_TOKEN ?? env.GITHUB_TOKEN },
    });
    if (ghRes.status === 0) {
      autoMergeTriggered = true;
      steps.push({
        name: '6. Auto-Merge Zero-Drift [REFACTOR]',
        status: 'pass',
        durationMs: Date.now() - tMerge,
        detail: `Enabled auto-merge on PR #${prNumber}`,
      });
    } else {
      steps.push({
        name: '6. Auto-Merge Zero-Drift [REFACTOR]',
        status: 'skipped',
        durationMs: Date.now() - tMerge,
        detail: `gh pr merge skipped (${(ghRes.stderr || '').trim().slice(0, 80) || 'check permissions'})`,
      });
    }
  }

  const report: CruxCiReport = {
    passed: errors.length === 0,
    projectDir,
    prType: resolvedPrType,
    prNumber,
    baseRef,
    steps,
    lintReport,
    prContract,
    dstSurvivalPct,
    adversarialScore,
    behavioralDiffEmpty,
    boardOutPath,
    autoMergeTriggered,
    errors,
  };

  writeGithubStepSummary(env, report);
  return report;
}
