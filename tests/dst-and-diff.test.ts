import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  canonicalFingerprint,
  computeBehavioralDiff,
  elicitAmbiguousScenarios,
  runDstVerification,
  type SimulatableSystem,
} from '../src/tools/dst-engine.js';
import { runGitBehavioralDiff } from '../src/tools/git-diff-runner.js';
import {
  ADVERSARIAL_FAULTS,
  ADVERSARIAL_NUMBERS,
  ADVERSARIAL_STRINGS,
  AdversarialPack,
  adversarialPrincipals,
  auditAdversarialCoverage,
} from '../src/tools/adversarial.js';
import { createTicketBoxSystem } from '../examples/ts/src/harness.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const CLI_JS = path.join(REPO_ROOT, 'dist', 'src', 'cli.js');

test(
  'Gate 2: TS Chaos DST achieves 100% survival on clean ticket-box and catches bugs',
  () => {
    const cleanSys = createTicketBoxSystem({ variant: 'clean' });
    const cleanReport = runDstVerification(cleanSys, {
      seeds: 150,
      maxStepsPerSeed: 18,
      faultProbability: 0.4,
    });
    assert.equal(cleanReport.passed, true, JSON.stringify(cleanReport.firstFailure, null, 2));
    assert.equal(cleanReport.chaosSurvivalRate, 100);
    assert.ok(cleanReport.faultsInjected > 50);

    const oversellSys = createTicketBoxSystem({ variant: 'buggy_oversell' });
    const oversellReport = runDstVerification(oversellSys, {
      seeds: 150,
      maxStepsPerSeed: 18,
      faultProbability: 0.4,
    });
    assert.equal(oversellReport.passed, false);
    assert.equal(oversellReport.firstFailure?.lawName, 'law_no_overselling');

    const leakSys = createTicketBoxSystem({ variant: 'buggy_leak' });
    const leakReport = runDstVerification(leakSys, {
      seeds: 150,
      maxStepsPerSeed: 18,
      faultProbability: 0.4,
    });
    assert.equal(leakReport.passed, false);
    assert.equal(leakReport.firstFailure?.lawName, 'law_zero_pii_or_secret_leak');
  },
);

test(
  'Gate 3a & 3b: TS Behavioral Diff proves Diff == ∅ on refactored ticket-box and catches drift',
  () => {
    const clean = createTicketBoxSystem({ variant: 'clean' });
    const refactored = createTicketBoxSystem({ variant: 'refactored' });
    const buggy = createTicketBoxSystem({ variant: 'buggy_oversell' });

    const refDiff = computeBehavioralDiff(clean, refactored, { maxDepth: 3, maxStates: 60 });
    assert.equal(refDiff.isEmpty, true);
    assert.equal(refDiff.autoMergeRefactorAllowed, true);

    const changeDiff = computeBehavioralDiff(clean, buggy, { maxDepth: 3, maxStates: 60 });
    assert.equal(changeDiff.isEmpty, false);
    assert.equal(changeDiff.autoMergeRefactorAllowed, false);

    const elicited = elicitAmbiguousScenarios(clean, { maxScenarios: 3 });
    assert.ok(elicited.length >= 1);
  },
);

test(
  'Regression Fix 5 [P1]: elicitAmbiguousScenarios works on non-SaaS domains & CLI --harness',
  () => {
    interface AudioWorld {
      usbConnected: boolean;
      activeOutput: 'usb_dac' | 'builtin';
      routingLocked: boolean;
    }
    type AudioAction = 'route_usb' | 'usb_disconnect' | 'lock_routing';

    const audioSystem: SimulatableSystem<AudioWorld, AudioAction> = {
      name: 'liveroute-audio-mini',
      initWorld: () => ({ usbConnected: true, activeOutput: 'builtin', routingLocked: false }),
      generateActions: () => ['route_usb', 'usb_disconnect', 'lock_routing'],
      describeAction: (a) => a,
      step: (w, a) => {
        if (a === 'usb_disconnect') {
          w.usbConnected = false;
          w.activeOutput = 'builtin';
          return { outcome: 'fallback:builtin' };
        }
        if (a === 'lock_routing') {
          w.routingLocked = !w.routingLocked;
          return { outcome: 'applied:locked' };
        }
        if (!w.usbConnected || w.routingLocked) {
          return { outcome: 'denied:device_unavailable' };
        }
        w.activeOutput = 'usb_dac';
        return { outcome: 'applied:usb_dac' };
      },
      reconcile: () => 0,
      isSettled: () => true,
      fingerprint: (w) => `${w.usbConnected}:${w.activeOutput}:${w.routingLocked}`,
      observableSummary: (w) =>
        `usb=${w.usbConnected}, out=${w.activeOutput}, lock=${w.routingLocked}`,
      laws: [
        {
          name: 'no_disconnected_output',
          kind: 'safety',
          description: 'Active output is never usb_dac while USB is disconnected.',
          check: (w) =>
            !w.usbConnected && w.activeOutput === 'usb_dac' ? 'Dangling USB output!' : true,
        },
      ],
    };

    const scenarios = elicitAmbiguousScenarios(audioSystem, { maxScenarios: 3, seeds: 40 });
    assert.ok(scenarios.length >= 1, 'Expected non-SaaS audio scenarios to be elicited');
    assert.ok(
      scenarios.some(
        (s) => s.signature.includes('usb_disconnect') || s.signature.includes('route_usb'),
      ),
    );

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-ext-harness-'));
    try {
      const harnessFile = path.join(tmp, 'harness.mjs');
      fs.writeFileSync(
        harnessFile,
        `export function createSimulatableSystem(opts = {}) {
          const variant = opts.variant || 'clean';
          return {
            name: 'external-audio (' + variant + ')',
            initWorld: () => ({ connected: true, output: 'builtin' }),
            generateActions: () => ['usb_disconnect', 'route_usb'],
            describeAction: (a) => a,
            step: (w, a) => {
              if (a === 'usb_disconnect') {
                w.connected = false;
                if (variant !== 'buggy') w.output = 'builtin';
                return { outcome: 'fallback' };
              }
              if (!w.connected) return { outcome: 'denied' };
              w.output = 'usb';
              return { outcome: 'applied' };
            },
            reconcile: () => 0,
            isSettled: () => true,
            fingerprint: (w) => w.connected + ':' + w.output,
            observableSummary: (w) => 'connected=' + w.connected + ',output=' + w.output,
            laws: [{
              name: 'no_dangling_usb',
              kind: 'safety',
              description: 'Never route to disconnected USB',
              check: (w) => (!w.connected && w.output === 'usb' ? 'dangling usb' : true),
            }],
          };
        }\n`,
        'utf8',
      );

      const vClean = spawnSync(
        'node',
        [CLI_JS, 'verify', tmp, '--harness', harnessFile, '--seeds', '30'],
        { encoding: 'utf8' },
      );
      assert.equal(vClean.status, 0, `${vClean.stdout}\n${vClean.stderr}`);
      assert.ok(vClean.stdout.includes('external-audio (clean)'));

      const vBuggy = spawnSync(
        'node',
        [CLI_JS, 'verify', tmp, '--harness', harnessFile, '--seeds', '30', '--buggy'],
        { encoding: 'utf8' },
      );
      assert.equal(vBuggy.status, 1, 'Expected buggy external harness to fail verify');
      assert.ok(vBuggy.stderr.includes('no_dangling_usb'));

      const dRef = spawnSync(
        'node',
        [CLI_JS, 'diff', tmp, '--harness', harnessFile, '--mode', 'refactor', '--require-empty'],
        { encoding: 'utf8' },
      );
      assert.equal(dRef.status, 0, `${dRef.stdout}\n${dRef.stderr}`);
      assert.ok(dRef.stdout.includes('BehavioralDiffEmpty=true'));

      const el = spawnSync('node', [CLI_JS, 'elicit', tmp, '--harness', harnessFile], {
        encoding: 'utf8',
      });
      assert.equal(el.status, 0, `${el.stdout}\n${el.stderr}`);
      assert.ok(el.stdout.includes('SCEN-1'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
);

test(
  'Upgrade 1 [v2.1]: canonicalFingerprint catches hidden fields & normalizes Map/Set/Date/bigint',
  () => {
    const shared = { tag: 'ok' };
    const s1 = {
      z: 1,
      a: {
        fader_db: -0,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        amount: 123n,
        channels: new Map<string, number>([
          ['ch2', 2],
          ['ch1', 1],
        ]),
        flags: new Set(['beta', 'alpha']),
        order: [1, 2, 3],
        left: shared,
        right: shared,
        missing: undefined,
        empty: null,
      },
    };
    const s2 = {
      a: {
        empty: null,
        missing: undefined,
        right: shared,
        left: shared,
        order: [1, 2, 3],
        flags: new Set(['alpha', 'beta']),
        channels: new Map<string, number>([
          ['ch1', 1],
          ['ch2', 2],
        ]),
        amount: 123n,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        fader_db: 0,
      },
      z: 1,
    };

    assert.equal(canonicalFingerprint(s1), canonicalFingerprint(s2));
    assert.equal(canonicalFingerprint(-0), canonicalFingerprint(0));
    assert.equal(canonicalFingerprint(Number.NaN), '"NaN"');
    assert.equal(canonicalFingerprint(Number.POSITIVE_INFINITY), '"Infinity"');
    assert.equal(canonicalFingerprint(Number.NEGATIVE_INFINITY), '"-Infinity"');
    assert.equal(canonicalFingerprint(123n), '"123n"');
    assert.notEqual(canonicalFingerprint([1, 2]), canonicalFingerprint([2, 1]));

    const sHiddenFader = structuredClone({
      z: 1,
      a: {
        fader_db: -6.5,
        channels: new Map([
          ['ch1', 1],
          ['ch2', 2],
        ]),
      },
    });
    const sOrigFader = structuredClone({
      z: 1,
      a: {
        fader_db: 0,
        channels: new Map([
          ['ch1', 1],
          ['ch2', 2],
        ]),
      },
    });
    assert.notEqual(canonicalFingerprint(sOrigFader), canonicalFingerprint(sHiddenFader));

    const sMapMutated = {
      z: 1,
      a: {
        fader_db: 0,
        channels: new Map([
          ['ch1', 1],
          ['ch2', 99],
        ]),
      },
    };
    assert.notEqual(canonicalFingerprint(sOrigFader), canonicalFingerprint(sMapMutated));

    const cyclic: Record<string, unknown> = { name: 'node' };
    cyclic.self = cyclic;
    assert.ok(canonicalFingerprint(cyclic).includes('[Circular]'));

    interface MixerWorld {
      muted: boolean;
      fader_db: number;
    }
    const makeMixer = (buggyFader: boolean): SimulatableSystem<MixerWorld, 'nudge' | 'mute'> => ({
      name: buggyFader ? 'mixer-buggy' : 'mixer-clean',
      initWorld: () => ({ muted: false, fader_db: 0 }),
      generateActions: () => ['nudge', 'mute'],
      describeAction: (a) => a,
      step: (w, a) => {
        if (a === 'mute') {
          w.muted = !w.muted;
          return { outcome: w.muted ? 'denied:muted' : 'applied:unmuted' };
        }
        w.fader_db = buggyFader ? -12.5 : -6.0;
        return { outcome: 'applied:nudge' };
      },
      reconcile: () => 0,
      isSettled: () => true,
      observableSummary: (w) => `muted=${w.muted}`,
      laws: [],
    });

    const diff = computeBehavioralDiff(makeMixer(false), makeMixer(true), {
      maxDepth: 2,
      maxStates: 20,
    });
    assert.equal(diff.isEmpty, false, 'canonicalFingerprint must catch hidden fader_db drift');
    assert.ok(diff.addedTransitions.length > 0 && diff.removedTransitions.length > 0);

    const elicited = elicitAmbiguousScenarios(makeMixer(false), { maxScenarios: 2, seeds: 20 });
    assert.ok(elicited.length >= 1);
    assert.ok(elicited[0]!.resultingFingerprint.includes('fader_db'));
  },
);

test(
  'Upgrade 2 [v2.1]: crux diff --git-base proves Diff == ∅ on refactor and catches 1-line regression',
  async () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-git-diff-e2e-'));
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
      fs.symlinkSync(
        path.join(REPO_ROOT, 'node_modules'),
        path.join(tmpRepo, 'node_modules'),
        'dir',
      );

      write(
        'package.json',
        JSON.stringify({ name: 'git-diff-demo', version: '0.1.0', type: 'module' }, null, 2) + '\n',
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
      write('.gitignore', 'node_modules/\ndist/\n');

      const harnessCode = `import { applyCommand, type MixerWorld } from './sync.js';

export function createSimulatableSystem() {
  return {
    name: 'git-diff-mixer',
    initWorld: (): MixerWorld => ({ usbConnected: true, output: 'builtin', fader_db: 0 }),
    generateActions: () => ['route_usb', 'usb_disconnect', 'nudge_fader'],
    describeAction: (a: string) => a,
    step: (w: MixerWorld, a: string) => ({ outcome: applyCommand(w, a) }),
    reconcile: () => 0,
    isSettled: () => true,
    observableSummary: (w: MixerWorld) => \`usb=\${w.usbConnected},out=\${w.output}\`,
    laws: [],
  };
}
`;

      // Commit v1: initial clean implementation
      write(
        'src/sync.ts',
        `export interface MixerWorld {
  usbConnected: boolean;
  output: 'builtin' | 'usb_dac';
  fader_db: number;
}

export function applyCommand(w: MixerWorld, action: string): string {
  if (action === 'usb_disconnect') {
    w.usbConnected = false;
    w.output = 'builtin';
    return 'fallback:builtin';
  }
  if (action === 'nudge_fader') {
    w.fader_db = -3.0;
    return 'applied:fader';
  }
  if (!w.usbConnected) return 'denied:no_usb';
  w.output = 'usb_dac';
  return 'applied:usb_dac';
}
`,
      );
      write('src/harness.ts', harnessCode);
      git(['add', '-A']);
      git(['commit', '-m', 'v1: initial clean implementation']);

      // Commit v2: pure internal refactor (identical behavior)
      write(
        'src/sync.ts',
        `export interface MixerWorld {
  usbConnected: boolean;
  output: 'builtin' | 'usb_dac';
  fader_db: number;
}

function handleDisconnect(w: MixerWorld): string {
  w.usbConnected = false;
  w.output = 'builtin';
  return 'fallback:builtin';
}

function handleFader(w: MixerWorld): string {
  w.fader_db = -3.0;
  return 'applied:fader';
}

export function applyCommand(w: MixerWorld, action: string): string {
  switch (action) {
    case 'usb_disconnect':
      return handleDisconnect(w);
    case 'nudge_fader':
      return handleFader(w);
    default:
      if (!w.usbConnected) return 'denied:no_usb';
      w.output = 'usb_dac';
      return 'applied:usb_dac';
  }
}
`,
      );
      git(['add', 'src/sync.ts']);
      git(['commit', '-m', 'v2: pure internal refactor']);

      const v2Cli = spawnSync(
        'node',
        [
          CLI_JS,
          'diff',
          tmpRepo,
          '--git-base',
          'HEAD~1',
          '--harness',
          'dist/src/harness.js',
          '--depth',
          '3',
          '--max-states',
          '40',
          '--require-empty',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(v2Cli.status, 0, `Expected exit 0 on refactor:\n${v2Cli.stdout}\n${v2Cli.stderr}`);
      assert.ok(v2Cli.stdout.includes('BaseRef=HEAD~1'));
      assert.ok(v2Cli.stdout.includes('HeadRef='));
      assert.ok(v2Cli.stdout.includes('BaseEdges='));
      assert.ok(v2Cli.stdout.includes('CandidateEdges='));
      assert.ok(v2Cli.stdout.includes('BehavioralDiffEmpty=true'));
      assert.ok(v2Cli.stdout.includes('AutoMergeRefactor=true'));

      const v2Api = await runGitBehavioralDiff({
        projectDir: tmpRepo,
        baseRef: 'HEAD~1',
        harnessRelPath: 'dist/src/harness.js',
        maxDepth: 3,
        maxStates: 40,
      });
      assert.equal(v2Api.diff.isEmpty, true);
      assert.equal(v2Api.diff.autoMergeRefactorAllowed, true);
      assert.ok(v2Api.diff.baseEdgesCount > 0);

      // Commit v3: 1-line subtle behavioral regression (hidden fader_db changed -3.0 -> -6.0)
      write(
        'src/sync.ts',
        `export interface MixerWorld {
  usbConnected: boolean;
  output: 'builtin' | 'usb_dac';
  fader_db: number;
}

function handleDisconnect(w: MixerWorld): string {
  w.usbConnected = false;
  w.output = 'builtin';
  return 'fallback:builtin';
}

function handleFader(w: MixerWorld): string {
  w.fader_db = -6.0;
  return 'applied:fader';
}

export function applyCommand(w: MixerWorld, action: string): string {
  switch (action) {
    case 'usb_disconnect':
      return handleDisconnect(w);
    case 'nudge_fader':
      return handleFader(w);
    default:
      if (!w.usbConnected) return 'denied:no_usb';
      w.output = 'usb_dac';
      return 'applied:usb_dac';
  }
}
`,
      );
      git(['add', 'src/sync.ts']);
      git(['commit', '-m', 'v3: subtle 1-line fader_db regression']);

      const v3Cli = spawnSync(
        'node',
        [
          CLI_JS,
          'diff',
          tmpRepo,
          '--git-base',
          'HEAD~1',
          '--harness',
          'dist/src/harness.js',
          '--depth',
          '3',
          '--max-states',
          '40',
          '--require-empty',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(v3Cli.status, 1, `Expected exit 1 on regression:\n${v3Cli.stdout}\n${v3Cli.stderr}`);
      assert.ok(v3Cli.stdout.includes('BehavioralDiffEmpty=false'));
      assert.ok(v3Cli.stdout.includes('AutoMergeRefactor=false'));
      assert.ok(!v3Cli.stdout.includes('Added=0 | Removed=0'), v3Cli.stdout);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  },
);

test(
  'Upgrade 3 [v2.1]: AdversarialPack fails happy-path (0/4) and passes 4/4 with factories',
  () => {
    assert.equal(ADVERSARIAL_NUMBERS.length, 7);
    assert.ok(Number.isNaN(ADVERSARIAL_NUMBERS[0]));
    assert.ok(ADVERSARIAL_STRINGS.includes('../etc/passwd'));
    assert.ok(ADVERSARIAL_STRINGS.includes('__proto__'));
    assert.deepEqual([...ADVERSARIAL_FAULTS], [
      'duplicate_webhook',
      'ambiguous_timeout_succeeded',
      'ambiguous_timeout_failed',
    ]);

    const owner = { actor: 'user' as const, userId: 'u1', orgId: 'orgA', role: 'owner' as const };
    const happyActions = [{ label: 'user.createCourse(c1)', principal: owner, kind: 'course.create' }];
    const failReport = auditAdversarialCoverage(happyActions, 'orgA');
    assert.equal(failReport.passed, false);
    assert.equal(failReport.score, 0);
    assert.deepEqual(failReport.covered, []);
    assert.deepEqual(failReport.missing, [
      'cross_tenant_actor',
      'unapproved_or_blank_agent',
      'unverified_or_wrong_webhook',
      'readonly_viewer',
    ]);

    const adv = adversarialPrincipals('orgA');
    assert.equal(adv.crossTenantAttacker.orgId, 'org_attacker_cross_tenant');
    assert.equal(adv.readOnlyViewer.role, 'viewer');
    assert.equal(adv.readOnlyViewer.orgId, 'orgA');
    assert.equal(adv.unapprovedAgent.approvalToken, undefined);
    assert.equal(adv.blankTokenAgent.approvalToken, '   ');
    assert.deepEqual(adv.wrongScopeAgent.scopes, ['read:only']);
    assert.equal(adv.unverifiedWebhook.verifiedSignature, false);
    assert.equal(adv.wrongProviderWebhook.provider, 'untrusted_provider');
    assert.equal(adv.wrongProviderWebhook.verifiedSignature, true);

    const fullActions = [
      ...happyActions,
      { label: 'adv.crossTenant', principal: adv.crossTenantAttacker },
      { label: 'adv.viewer', principal: adv.readOnlyViewer },
      { label: 'adv.unapprovedAgent', principal: adv.unapprovedAgent },
      { label: 'adv.blankTokenAgent', principal: adv.blankTokenAgent },
      { label: 'adv.wrongScopeAgent', principal: adv.wrongScopeAgent },
      { label: 'adv.unverifiedWebhook', principal: adv.unverifiedWebhook },
      { label: 'adv.wrongProviderWebhook', principal: adv.wrongProviderWebhook },
    ];
    const passReport = AdversarialPack.auditCoverage(fullActions, 'orgA');
    assert.equal(passReport.passed, true);
    assert.equal(passReport.score, 100);
    assert.equal(passReport.covered.length, 4);
    assert.deepEqual(passReport.missing, []);
  },
);
