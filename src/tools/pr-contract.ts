export type PrType = 'LAW' | 'PLATFORM' | 'IMPL' | 'REFACTOR' | 'WIDGET';

export interface PrContractOptions {
  /** Optional custom source root for brownfield migrations (e.g. "src/crux"). */
  srcDir?: string;
}

export interface PrContractResult {
  prType: PrType;
  files: string[];
  passed: boolean;
  requiresHumanReview: boolean;
  requiresSecurityReview: boolean;
  requiresBehavioralDiffEmpty: boolean;
  autoMergeEligible: boolean;
  violations: string[];
  notes: string[];
}

function normalize(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Polyglot + Monorepo + Brownfield-aware path classifier supporting TS (.ts), Python (.py), and Rust (.rs),
 * at repo root (`src/...`), brownfield (`src/crux/...` or custom `--src-dir`), or monorepo sub-packages
 * (`services/foo/src/...`, `examples/bar/src/...`).
 */
function stripServicePrefix(raw: string, customSrcDir?: string): string {
  let f = normalize(raw);
  if (customSrcDir) {
    const normSrc = normalize(customSrcDir).replace(/\/+$/, '');
    if (normSrc && normSrc !== '.' && normSrc !== 'src') {
      if (f.startsWith(`${normSrc}/`)) {
        return `src/${f.slice(normSrc.length + 1)}`;
      }
      const embedded = `/${normSrc}/`;
      const embIdx = f.indexOf(embedded);
      if (embIdx !== -1) {
        return `src/${f.slice(embIdx + embedded.length)}`;
      }
    }
  }
  const idx = f.indexOf('/src/');
  if (idx !== -1) {
    f = f.slice(idx + 1); // returns "src/..."
  }
  if (f.startsWith('src/crux/')) {
    f = `src/${f.slice('src/crux/'.length)}`;
  }
  return f;
}

function isProtectedTruthFile(raw: string, customSrcDir?: string): boolean {
  const f = stripServicePrefix(raw, customSrcDir);
  return (
    f.startsWith('src/laws/') ||
    f.startsWith('src/platform/') ||
    /^src\/domain\/policies\.(ts|py|rs)$/.test(f) ||
    /^src\/clouds\/[^/]+\/contract\.(ts|py|rs)$/.test(f)
  );
}

function isVerificationHarnessFile(raw: string, customSrcDir?: string): boolean {
  const f = stripServicePrefix(raw, customSrcDir);
  return /^src\/harness\.(ts|py|rs)$/.test(f) || /(^|\/)harness\.(ts|py|rs)$/.test(f);
}

function isTestFile(raw: string): boolean {
  const f = normalize(raw);
  return (
    f.startsWith('tests/') ||
    f.includes('/tests/') ||
    f.startsWith('test/') ||
    f.includes('/test/') ||
    /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f) ||
    /(^|\/)(test_[^/]+|[^/]+_test)\.py$/.test(f) ||
    /(^|\/)[^/]+_tests?\.rs$/.test(f)
  );
}

function isShadowAuditTestFile(raw: string): boolean {
  const f = normalize(raw);
  return /(^|\/)tests\/(shadow-audit[^/]*\.test\.[^/]+|shadow_audit[^/]*)$/.test(f);
}

function isWidgetOrDesignFile(raw: string, customSrcDir?: string): boolean {
  const f = stripServicePrefix(raw, customSrcDir);
  return f.startsWith('src/surface/widgets/') || f.startsWith('src/surface/design/');
}

function isPlatformOrPolicyFile(raw: string, customSrcDir?: string): boolean {
  const f = stripServicePrefix(raw, customSrcDir);
  return f.startsWith('src/platform/') || /^src\/domain\/policies\.(ts|py|rs)$/.test(f);
}

function isHarnessMetaFile(f: string): boolean {
  return (
    f === '.harness-manifest.json' ||
    f === 'CLAUDE.md' ||
    f.endsWith('AGENTS.md') ||
    f.endsWith('WORKFLOW.md') ||
    f.startsWith('.claude/') ||
    f.startsWith('.agents/') ||
    f.startsWith('.opencode/') ||
    f.startsWith('docs/')
  );
}

/**
 * Gate 1b — Polyglot PR Contract & Anti-Reward-Hacking Gate (TS, Python, Rust, Monorepos & @vaubaan/harness).
 * Strictly enforces which files each PR type may modify so an [IMPL] or [REFACTOR] agent
 * can NEVER silently weaken laws, policies, secrets, cloud contracts, tests, or verification harnesses.
 */
export function checkPrContract(
  prType: PrType,
  rawFiles: string[],
  options: PrContractOptions = {},
): PrContractResult {
  const files = rawFiles.map(normalize).filter(Boolean);
  const violations: string[] = [];
  const notes: string[] = [];
  const srcDir = options.srcDir;

  if (files.length === 0) {
    violations.push('No changed files provided.');
  }

  for (const f of files) {
    if (prType === 'LAW') {
      const allowed =
        isProtectedTruthFile(f, srcDir) || isHarnessMetaFile(f) || isShadowAuditTestFile(f);
      if (!allowed) {
        violations.push(
          '[LAW] PR may only change laws/, platform/, domain/policies.{ts,py,rs}, ' +
            'clouds/*/contract.{ts,py,rs}, tests/shadow-audit*.test.* / tests/shadow_audit*, ' +
            `or @vaubaan/harness docs — unexpected file: "${f}". ` +
            'Open a separate [IMPL] PR for implementation changes.',
        );
      }
    } else if (prType === 'PLATFORM') {
      const allowed = isProtectedTruthFile(f, srcDir) || isHarnessMetaFile(f);
      if (!allowed) {
        violations.push(
          '[PLATFORM] PR may only change laws/, platform/, domain/policies.{ts,py,rs}, ' +
            `clouds/*/contract.{ts,py,rs}, or @vaubaan/harness docs — unexpected file: "${f}". ` +
            'Open a separate [IMPL] PR for implementation changes.',
        );
      }
    } else if (prType === 'IMPL') {
      if (isProtectedTruthFile(f, srcDir)) {
        violations.push(
          `ANTI-REWARD-HACKING BLOCK: [IMPL] PR cannot modify protected truth/security file "${f}". ` +
            'Open a human-reviewed [LAW] or [PLATFORM] PR first.',
        );
      } else if (isWidgetOrDesignFile(f, srcDir)) {
        violations.push(
          `[IMPL] PR should not bundle UI widget changes ("${f}"). Open a dedicated [WIDGET] PR.`,
        );
      }
    } else if (prType === 'REFACTOR') {
      if (isProtectedTruthFile(f, srcDir)) {
        violations.push(
          `ANTI-REWARD-HACKING BLOCK: [REFACTOR] PR cannot modify "${f}". ` +
            'Pure refactors must keep laws, policies, platform, and contracts untouched.',
        );
      } else if (isTestFile(f) || isVerificationHarnessFile(f, srcDir)) {
        violations.push(
          'ANTI-REWARD-HACKING BLOCK: [REFACTOR] PR cannot modify tests or verification harness ' +
            `"${f}" while auto-merge eligible.`,
        );
      } else if (isWidgetOrDesignFile(f, srcDir)) {
        violations.push(
          `[REFACTOR] PR cannot mix widget visual edits ("${f}"). Use a [WIDGET] PR.`,
        );
      }
    } else if (prType === 'WIDGET') {
      const stripped = stripServicePrefix(f, srcDir);
      const allowed =
        isWidgetOrDesignFile(f, srcDir) ||
        stripped.startsWith('src/surface/web/') ||
        stripped.startsWith('src/surface/mod.') ||
        f.startsWith('src-tauri/') ||
        isHarnessMetaFile(f) ||
        stripped.startsWith('tests/widgets/');
      if (!allowed) {
        violations.push(
          `[WIDGET] PR may ONLY modify src/surface/**, src-tauri/**, or harness docs — forbidden file: "${f}".`,
        );
      }
    }
  }

  const touchesPlatformOrPolicies = files.some((f) => isPlatformOrPolicyFile(f, srcDir));
  const touchesWidgets = files.some((f) =>
    stripServicePrefix(f, srcDir).startsWith('src/surface/widgets/'),
  );

  const requiresBehavioralDiffEmpty = prType === 'REFACTOR';
  const requiresHumanReview = prType !== 'REFACTOR';
  const requiresSecurityReview =
    prType === 'PLATFORM' || touchesPlatformOrPolicies || touchesWidgets;
  const autoMergeEligible = prType === 'REFACTOR' && violations.length === 0;

  if (prType === 'REFACTOR') {
    notes.push(
      'Requires Gate 3 proof: Behavioral Diff == ∅ before auto-merge (tests/** and harness.* locked).',
    );
  }
  if (prType === 'IMPL') {
    notes.push(
      'Human Cockpit review: inspect Behavioral Diff + elicited ambiguous scenarios only (~5 min).',
    );
  }
  if (prType === 'LAW' || prType === 'PLATFORM') {
    notes.push('Mandatory human architectural/security approval. Auto-merge permanently disabled.');
  }
  if (prType === 'WIDGET') {
    notes.push('Verify multi-state widget snapshots + CSP allowedDomains diff.');
  }

  return {
    prType,
    files,
    passed: violations.length === 0,
    requiresHumanReview,
    requiresSecurityReview,
    requiresBehavioralDiffEmpty,
    autoMergeEligible,
    violations,
    notes,
  };
}
