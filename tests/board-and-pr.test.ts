import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { runPolyglotArchLint } from '../src/tools/polyglot-linter.js';
import { checkPrContract } from '../src/tools/pr-contract.js';
import { bootstrapProject } from '../src/tools/bootstrap.js';
import { runCruxBoard } from '../src/tools/board-generator.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const CLI_JS = path.join(REPO_ROOT, 'dist', 'src', 'cli.js');

test(
  'Gate 1b & Fix 3 [P0]: PR Contract locks tests/** & harness.* in [REFACTOR] and allows shadow-audit in [LAW]',
  () => {
    const okPolyImpl = checkPrContract('IMPL', [
      'services/web/src/syncs/billing.sync.ts',
      'services/excel-py/src/syncs/billing.py',
      'crates/core/src/syncs/billing.rs',
    ]);
    assert.equal(okPolyImpl.passed, true);

    const hackedPyLaw = checkPrContract('IMPL', ['services/excel-py/src/laws/billing.py']);
    assert.equal(hackedPyLaw.passed, false);
    assert.ok(hackedPyLaw.violations.some((v) => v.includes('ANTI-REWARD-HACKING')));

    const hackedBrownfieldLaw = checkPrContract('IMPL', ['src/crux/laws/billing.laws.ts']);
    assert.equal(hackedBrownfieldLaw.passed, false);
    assert.ok(hackedBrownfieldLaw.violations.some((v) => v.includes('ANTI-REWARD-HACKING')));

    const hackedRsPolicy = checkPrContract('IMPL', ['crates/core/src/domain/policies.rs']);
    assert.equal(hackedRsPolicy.passed, false);

    const hackedPyContract = checkPrContract('REFACTOR', [
      'services/excel-py/src/clouds/stripe/contract.py',
    ]);
    assert.equal(hackedPyContract.passed, false);

    const refactorLockMsg =
      'ANTI-REWARD-HACKING BLOCK: [REFACTOR] PR cannot modify tests or verification harness';
    const hackedRefactorTest = checkPrContract('REFACTOR', ['tests/behavioral-diff.test.ts']);
    assert.equal(hackedRefactorTest.passed, false);
    assert.equal(hackedRefactorTest.autoMergeEligible, false);
    assert.ok(hackedRefactorTest.violations.some((v) => v.includes(refactorLockMsg)));

    const hackedRefactorHarness = checkPrContract('REFACTOR', ['src/harness.ts']);
    assert.equal(hackedRefactorHarness.passed, false);
    assert.equal(hackedRefactorHarness.autoMergeEligible, false);
    assert.ok(hackedRefactorHarness.violations.some((v) => v.includes(refactorLockMsg)));

    const hackedRefactorPyHarness = checkPrContract('REFACTOR', ['services/py/src/harness.py']);
    assert.equal(hackedRefactorPyHarness.passed, false);

    const okLawShadowAuditTs = checkPrContract('LAW', [
      'src/laws/billing.laws.ts',
      'tests/shadow-audit-legacy.test.ts',
    ]);
    assert.equal(okLawShadowAuditTs.passed, true, JSON.stringify(okLawShadowAuditTs.violations));

    const okLawShadowAuditPy = checkPrContract('LAW', [
      'src/laws/billing.py',
      'tests/shadow_audit_billing.py',
    ]);
    assert.equal(okLawShadowAuditPy.passed, true, JSON.stringify(okLawShadowAuditPy.violations));

    const badLawRegularTest = checkPrContract('LAW', ['tests/billing.test.ts']);
    assert.equal(badLawRegularTest.passed, false);

    const okRefactor = checkPrContract('REFACTOR', ['crates/core/src/syncs/billing.rs']);
    assert.equal(okRefactor.passed, true);
    assert.equal(okRefactor.requiresBehavioralDiffEmpty, true);
    assert.equal(okRefactor.autoMergeEligible, true);

    const okPlatform = checkPrContract('PLATFORM', [
      'services/excel-py/src/platform/secrets.py',
      'crates/core/src/domain/policies.rs',
      '.github/workflows/crux.yml',
      'package.json',
      'src/app.ts',
    ]);
    assert.equal(okPlatform.passed, true, JSON.stringify(okPlatform.violations));
    assert.equal(okPlatform.requiresHumanReview, true);
    assert.equal(okPlatform.requiresSecurityReview, true);
    assert.equal(okPlatform.autoMergeEligible, false);

    // Anti-bypass checks: IMPL & REFACTOR cannot touch src/app.*, .github/**, manifests, or ghost folders
    for (const prType of ['IMPL', 'REFACTOR'] as const) {
      for (const forbidden of [
        'src/app.ts',
        'services/py/src/app.py',
        '.github/workflows/crux.yml',
        'package.json',
        'Cargo.toml',
        'pyproject.toml',
      ]) {
        const res = checkPrContract(prType, [forbidden]);
        assert.equal(res.passed, false, `Expected ${prType} to block ${forbidden}`);
        assert.ok(
          res.violations.some((v) => v.includes('ANTI-REWARD-HACKING')),
          `Expected ANTI-REWARD-HACKING for ${prType} on ${forbidden}: ${res.violations.join('; ')}`,
        );
      }
      for (const ghost of ['src/yolo/stripe-bypass.ts', 'api/pay.ts', 'scripts/hack.py']) {
        const res = checkPrContract(prType, [ghost]);
        assert.equal(res.passed, false, `Expected ${prType} to block ghost file ${ghost}`);
        assert.ok(
          res.violations.some((v) => v.includes('ANTI-BYPASS')),
          `Expected ANTI-BYPASS for ${prType} on ${ghost}: ${res.violations.join('; ')}`,
        );
      }
    }

    // [LAW] may wire src/app.* alongside laws/, but cannot alter CI workflows
    assert.equal(checkPrContract('LAW', ['src/laws/ticket.ts', 'src/app.ts']).passed, true);
    assert.equal(checkPrContract('LAW', ['.github/workflows/crux.yml']).passed, false);
  },
);

test(
  'Bootstrap CLI scaffolds valid 6-folder projects with src/app.{ts,py,rs} for TS, Python & Rust',
  () => {
    const tmpTs = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-boot-ts-'));
    const tmpPy = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-boot-py-'));
    const tmpRs = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-boot-rs-'));

    try {
      // 1. TypeScript bootstrap -> lint (ARCH-000..011) + tsc + verify --app + board --app
      bootstrapProject(tmpTs, 'demo-ts', 'ts');
      assert.ok(fs.existsSync(path.join(tmpTs, 'src/app.ts')));
      const lintTs = runPolyglotArchLint(tmpTs, 'auto');
      assert.deepEqual(lintTs.languagesChecked, ['ts']);
      assert.equal(lintTs.passed, true, JSON.stringify(lintTs.diagnostics, null, 2));
      const tscBin = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsc');
      const typeRoots = path.join(REPO_ROOT, 'node_modules', '@types');
      execSync(
        `"${tscBin}" --typeRoots "${typeRoots}" -p "${path.join(tmpTs, 'tsconfig.json')}"`,
        { stdio: 'pipe' },
      );
      const bootVerify = spawnSync(
        'node',
        [CLI_JS, 'verify', tmpTs, '--app', 'dist/src/app.js', '--seeds', '20'],
        { encoding: 'utf8' },
      );
      assert.equal(bootVerify.status, 0, `${bootVerify.stdout}\n${bootVerify.stderr}`);
      const bootBoardOut = path.join(tmpTs, 'boot-board.html');
      const bootBoard = spawnSync(
        'node',
        [CLI_JS, 'board', tmpTs, '--app', 'dist/src/app.js', '--out', bootBoardOut, '--seeds', '20'],
        { encoding: 'utf8' },
      );
      assert.equal(bootBoard.status, 0, `${bootBoard.stdout}\n${bootBoard.stderr}`);
      assert.ok(fs.existsSync(bootBoardOut));

      // 2. Python bootstrap -> lint (ARCH-000..011) + python3 compileall
      bootstrapProject(tmpPy, 'demo-py', 'python');
      assert.ok(fs.existsSync(path.join(tmpPy, 'src/app.py')));
      const lintPy = runPolyglotArchLint(tmpPy, 'auto');
      assert.deepEqual(lintPy.languagesChecked, ['python']);
      assert.equal(lintPy.passed, true, JSON.stringify(lintPy.diagnostics, null, 2));
      execSync(`python3 -m compileall -q "${path.join(tmpPy, 'src')}"`, { stdio: 'pipe' });

      // 3. Rust bootstrap -> lint (ARCH-000..011) + cargo check
      bootstrapProject(tmpRs, 'demo_rs', 'rust');
      assert.ok(fs.existsSync(path.join(tmpRs, 'src/app.rs')));
      const lintRs = runPolyglotArchLint(tmpRs, 'auto');
      assert.deepEqual(lintRs.languagesChecked, ['rust']);
      assert.equal(lintRs.passed, true, JSON.stringify(lintRs.diagnostics, null, 2));
      execSync(`cargo check --manifest-path "${path.join(tmpRs, 'Cargo.toml')}"`, {
        stdio: 'pipe',
      });
    } finally {
      fs.rmSync(tmpTs, { recursive: true, force: true });
      fs.rmSync(tmpPy, { recursive: true, force: true });
      fs.rmSync(tmpRs, { recursive: true, force: true });
    }
  },
);

test('Package exports (@vaubaan/crux/*) and polyglot CLI --src-dir/--exclude work E2E', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license: string;
    bin: Record<string, string>;
    exports: Record<string, { import: string; types: string }>;
  };
  assert.equal(pkg.name, '@vaubaan/crux');
  assert.equal(pkg.version, '3.0.0');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.bin.crux, './dist/src/cli.js');
  assert.equal(pkg.bin.cx, './dist/src/cli.js');

  const expectedSubpaths = [
    '.',
    './core',
    './runtime',
    './board',
    './dst',
    './git-diff',
    './adversarial',
    './lint',
    './pr-contract',
  ];
  for (const sub of expectedSubpaths) {
    const entry = pkg.exports[sub];
    assert.ok(entry, `Missing export ${sub}`);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, entry.import)), `Missing ${entry.import}`);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, entry.types)), `Missing ${entry.types}`);
  }

  const runtimeMod = await import(path.join(REPO_ROOT, 'dist/src/core/runtime.js'));
  const boardMod = await import(path.join(REPO_ROOT, 'dist/src/tools/board-generator.js'));
  const dstMod = await import(path.join(REPO_ROOT, 'dist/src/tools/dst-engine.js'));
  const gitDiffMod = await import(path.join(REPO_ROOT, 'dist/src/tools/git-diff-runner.js'));
  const advMod = await import(path.join(REPO_ROOT, 'dist/src/tools/adversarial.js'));
  const lintMod = await import(path.join(REPO_ROOT, 'dist/src/tools/lint.js'));
  const prMod = await import(path.join(REPO_ROOT, 'dist/src/tools/pr-contract.js'));
  assert.equal(typeof runtimeMod.createCruxApp, 'function');
  assert.equal(typeof runtimeMod.defineCloud, 'function');
  assert.equal(typeof runtimeMod.definePolicy, 'function');
  assert.equal(typeof runtimeMod.defineLaw, 'function');
  assert.equal(typeof runtimeMod.defineSync, 'function');
  assert.equal(typeof runtimeMod.defineWidget, 'function');
  assert.equal(typeof runtimeMod.defineSimulation, 'function');
  assert.equal(typeof boardMod.generateCruxBoardHtml, 'function');
  assert.equal(typeof boardMod.runCruxBoard, 'function');
  assert.equal(typeof dstMod.canonicalFingerprint, 'function');
  assert.equal(typeof dstMod.runDstVerification, 'function');
  assert.equal(typeof dstMod.computeBehavioralDiff, 'function');
  assert.equal(typeof dstMod.elicitAmbiguousScenarios, 'function');
  assert.equal(typeof gitDiffMod.runGitBehavioralDiff, 'function');
  assert.equal(typeof advMod.adversarialPrincipals, 'function');
  assert.equal(typeof advMod.auditAdversarialCoverage, 'function');
  assert.equal(typeof advMod.AdversarialPack, 'object');
  assert.equal(typeof lintMod.runArchLint, 'function');
  assert.equal(typeof lintMod.runPolyglotArchLint, 'function');
  assert.equal(typeof prMod.checkPrContract, 'function');

  // Verify polyglot subprocess forwarding (--src-dir + --exclude) for Python & Rust
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-poly-sub-'));
  try {
    const write = (rel: string, content: string) => {
      const full = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    };
    write('src/crux/surface/leak.py', `def f(email):\n    print('leak', email)\n`);
    write('src/crux/surface/leak.rs', `pub fn f(email: &str) { println!("leak {email}"); }\n`);
    write('src/crux/platform/telemetry.py', `def emit(m): print(m)\n`);
    write('src/crux/platform/telemetry.rs', `pub fn emit(m: &str) { println!("{m}"); }\n`);

    const badPoly = runPolyglotArchLint(tmp, 'auto', { srcDir: 'src/crux' });
    assert.equal(badPoly.passed, false);
    assert.deepEqual(badPoly.languagesChecked, ['python', 'rust']);
    const pyArch002 = badPoly.diagnostics.filter(
      (d) => d.language === 'python' && d.rule === 'ARCH-002',
    );
    const rsArch002 = badPoly.diagnostics.filter(
      (d) => d.language === 'rust' && d.rule === 'ARCH-002',
    );
    assert.equal(pyArch002.length, 1);
    assert.equal(rsArch002.length, 1);

    const cleanPoly = runPolyglotArchLint(tmp, 'auto', {
      srcDir: 'src/crux',
      exclude: ['leak.py', 'leak.rs'],
    });
    assert.equal(cleanPoly.passed, true, JSON.stringify(cleanPoly.diagnostics, null, 2));
    assert.equal(cleanPoly.filesChecked, 2);

    const refBlock = spawnSync(
      'node',
      [
        CLI_JS,
        'pr-check',
        '--type',
        'REFACTOR',
        '--files',
        'tests/behavioral-diff.test.ts,src/harness.ts',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(refBlock.status, 1);
    assert.ok(refBlock.stderr.includes('ANTI-REWARD-HACKING BLOCK'));

    const lawOk = spawnSync(
      'node',
      [
        CLI_JS,
        'pr-check',
        '--type',
        'LAW',
        '--files',
        'src/laws/billing.laws.ts,tests/shadow-audit-legacy.test.ts',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(lawOk.status, 0, `${lawOk.stdout}\n${lawOk.stderr}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test(
  'v3.0 [Board E2E]: crux board --git-base HEAD~1 highlights FORBID (← PERMIT) policy hardening diff',
  async () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-board-e2e-'));
    const tmpHtml = path.join(tmpRepo, 'out', 'review-board.html');
    try {
      const git = (args: string[]) => {
        const res = spawnSync('git', args, {
          cwd: tmpRepo,
          encoding: 'utf8',
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Crux Tester',
            GIT_AUTHOR_EMAIL: 'tester@crux.local',
            GIT_COMMITTER_NAME: 'Crux Tester',
            GIT_COMMITTER_EMAIL: 'tester@crux.local',
          },
        });
        assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stdout}\n${res.stderr}`);
      };
      const write = (rel: string, content: string) => {
        const full = path.join(tmpRepo, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, 'utf8');
      };

      git(['init', '-b', 'main']);

      const nmDir = path.join(tmpRepo, 'node_modules');
      fs.mkdirSync(path.join(nmDir, '@vaubaan'), { recursive: true });
      fs.symlinkSync(REPO_ROOT, path.join(nmDir, '@vaubaan', 'crux'), 'dir');
      fs.symlinkSync(path.join(REPO_ROOT, 'node_modules', '.bin'), path.join(nmDir, '.bin'), 'dir');
      fs.symlinkSync(
        path.join(REPO_ROOT, 'node_modules', 'typescript'),
        path.join(nmDir, 'typescript'),
        'dir',
      );
      fs.symlinkSync(
        path.join(REPO_ROOT, 'node_modules', '@types'),
        path.join(nmDir, '@types'),
        'dir',
      );

      write(
        'package.json',
        JSON.stringify({ name: 'board-pr-diff-demo', version: '0.1.0', type: 'module' }, null, 2) +
          '\n',
      );
      write(
        'tsconfig.json',
        JSON.stringify(
          {
            compilerOptions: {
              target: 'ES2022',
              module: 'NodeNext',
              moduleResolution: 'NodeNext',
              rootDir: '.',
              outDir: './dist',
              strict: true,
              skipLibCheck: true,
            },
            include: ['src/**/*.ts'],
          },
          null,
          2,
        ) + '\n',
      );
      write('.gitignore', 'node_modules/\ndist/\nout/\n');
      write(
        'src/clouds/billing/contract.ts',
        `export const FIELD_CLASSIFICATIONS = {
  invoiceId: 'public',
  orgId: 'internal',
  customerEmail: 'pii',
  apiKey: 'secret',
} as const;\n`,
      );

      const makeAppSource = (allowUnapprovedAgentDelete: boolean) => {
        const agentBranch = allowUnapprovedAgentDelete
          ? "return { effect: 'permit', reason: 'buggy_unapproved_agent_permitted' };"
          : [
              "if (!principal.approvalToken?.trim()) {",
              "          return { effect: 'forbid', reason: 'approval_token_required' };",
              '        }',
              "        return { effect: 'permit', reason: 'approved_agent_ok' };",
            ].join('\n');

        return `import {
  createCruxApp,
  defineCloud,
  defineLaw,
  definePolicy,
  defineSync,
  defineWidget,
} from '@vaubaan/crux/runtime';
import { FIELD_CLASSIFICATIONS } from './clouds/billing/contract.js';

interface World { deletedCount: number; }
type Action = 'invoice.delete';

export const app = createCruxApp<World, Action>({
  name: 'board-pr-diff-demo',
  targetOrgId: 'orgA',
  clouds: [
    defineCloud({
      name: 'billing',
      label: 'Billing Cloud',
      fields: { ...FIELD_CLASSIFICATIONS },
      operations: ['deleteInvoice'],
    }),
  ],
  policy: definePolicy<Action>({
    actions: ['invoice.delete'],
    evaluate: (principal, _action, targetOrgId) => {
      if (principal.actor === 'system') return { effect: 'permit', reason: 'system_ok' };
      if (principal.actor === 'webhook') return { effect: 'forbid', reason: 'webhook_denied' };
      if (principal.orgId !== targetOrgId) {
        return { effect: 'forbid', reason: 'cross_tenant_denied' };
      }
      if (principal.actor === 'agent') {
        if (!principal.scopes.includes('billing:refund')) {
          return { effect: 'forbid', reason: 'missing_scope' };
        }
        ${agentBranch}
      }
      return principal.role === 'owner'
        ? { effect: 'permit', reason: 'owner_ok' }
        : { effect: 'forbid', reason: 'viewer_denied' };
    },
  }),
  syncs: [
    defineSync<World, Action>({
      action: 'invoice.delete',
      description: 'Delete an invoice safely',
      run: (state) => ({
        status: 'applied',
        reason: 'invoice_deleted',
        nextState: { deletedCount: state.deletedCount + 1 },
        effects: [],
      }),
    }),
  ],
  laws: [
    defineLaw<World>({
      id: 'deleted_count_non_negative',
      kind: 'safety',
      statement: 'Deleted invoice count never drops below zero.',
      holds: (w) => (w.deletedCount >= 0 ? true : 'negative_count'),
    }),
  ],
  widgets: [
    defineWidget({
      uri: 'ui://billing-board',
      title: 'Billing Board',
      allowedDomains: [],
      hasTextFallback: true,
      renderTextFallback: (w) => \`deleted=\${(w as World).deletedCount}\`,
    }),
  ],
  initState: () => ({ deletedCount: 0 }),
});

export default app;
`;
      };

      write('src/app.ts', makeAppSource(true));
      git(['add', '-A']);
      git(['commit', '-m', 'v1: flawed policy allowing unapproved agent on invoice.delete']);

      write('src/app.ts', makeAppSource(false));
      git(['add', 'src/app.ts']);
      git(['commit', '-m', 'v2: harden policy to deny unapproved agent on invoice.delete']);

      const cli = spawnSync(
        'node',
        [
          CLI_JS,
          'board',
          tmpRepo,
          '--app',
          'dist/src/app.js',
          '--git-base',
          'HEAD~1',
          '--out',
          tmpHtml,
          '--seeds',
          '25',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(cli.status, 0, `crux board failed (${cli.status}):\n${cli.stdout}\n${cli.stderr}`);
      assert.ok(fs.existsSync(tmpHtml), 'Expected generated HTML board file to exist');
      const html = fs.readFileSync(tmpHtml, 'utf8');
      assert.ok(html.includes('<svg'), 'Expected live SVG topology in generated HTML');
      assert.ok(html.includes('FORBID (← PERMIT)'), 'Expected FORBID (← PERMIT) PR diff in HTML');
      assert.ok(cli.stdout.includes('PolicyDiffChanges='), cli.stdout);

      const boardRes = await runCruxBoard({
        projectDir: tmpRepo,
        appPath: 'dist/src/app.js',
        gitBase: 'HEAD~1',
        outPath: tmpHtml,
        seeds: 25,
      });
      assert.ok(
        boardRes.policyDiffChanges >= 2,
        `Expected >=2 policy hardening changes, got ${boardRes.policyDiffChanges}`,
      );
      assert.equal(boardRes.lintPassed, true);
      assert.equal(boardRes.lintViolations, 0);
      assert.equal(boardRes.dstSurvivalPct, 100);
      assert.equal(boardRes.behavioralDiffEmpty, false);

      const verifyCli = spawnSync(
        'node',
        [CLI_JS, 'verify', tmpRepo, '--app', 'dist/src/app.js', '--seeds', '25'],
        { encoding: 'utf8' },
      );
      assert.equal(verifyCli.status, 0, `${verifyCli.stdout}\n${verifyCli.stderr}`);
      assert.ok(verifyCli.stdout.includes('Chaos Survival Score: 100%'));

      const diffCli = spawnSync(
        'node',
        [
          CLI_JS,
          'diff',
          tmpRepo,
          '--git-base',
          'HEAD~1',
          '--app',
          'dist/src/app.js',
          '--depth',
          '2',
          '--max-states',
          '30',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(diffCli.status, 0, `${diffCli.stdout}\n${diffCli.stderr}`);
      assert.ok(diffCli.stdout.includes('BehavioralDiffEmpty=false'));
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  },
);
