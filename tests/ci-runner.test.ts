import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  parsePrTypeFromTitle,
  readGithubPrContext,
  runCruxCi,
} from '../src/tools/ci-runner.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const TS_EXAMPLE = path.join(REPO_ROOT, 'examples', 'ts');
const TS_COMPILED_APP = path.join(REPO_ROOT, 'dist', 'examples', 'ts', 'src', 'app.js');

function git(cwd: string, cmd: string): void {
  execSync(`git ${cmd}`, { cwd, stdio: 'pipe' });
}

test('crux ci: parses PR prefixes and reads GitHub Actions event payload', () => {
  assert.equal(parsePrTypeFromTitle('[LAW] Add overselling invariant'), 'LAW');
  assert.equal(parsePrTypeFromTitle('[REFACTOR] Simplify ticket sync'), 'REFACTOR');
  assert.equal(parsePrTypeFromTitle('fix: missing prefix'), undefined);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-ci-evt-'));
  try {
    const evtFile = path.join(tmpDir, 'event.json');
    fs.writeFileSync(
      evtFile,
      JSON.stringify({
        pull_request: {
          title: '[IMPL] Add ticket refund flow',
          number: 42,
          base: { ref: 'main' },
        },
      }),
    );
    const ctx = readGithubPrContext({
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: evtFile,
    });
    assert.equal(ctx.isPullRequest, true);
    assert.equal(ctx.title, '[IMPL] Add ticket refund flow');
    assert.equal(ctx.number, 42);
    assert.equal(ctx.baseRef, 'main');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('crux ci: runs full local pipeline (guardrails + DST + board + step summary)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-ci-local-'));
  try {
    const boardOut = path.join(tmpDir, 'crux-board.html');
    const summaryFile = path.join(tmpDir, 'step-summary.md');

    const report = await runCruxCi({
      projectDir: TS_EXAMPLE,
      appPath: TS_COMPILED_APP,
      seeds: 40,
      boardOut,
      env: { GITHUB_STEP_SUMMARY: summaryFile },
    });

    assert.equal(report.passed, true, `Unexpected errors: ${report.errors.join('; ')}`);
    assert.equal(report.dstSurvivalPct, 100);
    assert.equal(report.adversarialScore, 100);
    assert.ok(fs.existsSync(boardOut));
    assert.ok(fs.readFileSync(boardOut, 'utf8').includes('ticket-box'));

    const summary = fs.readFileSync(summaryFile, 'utf8');
    assert.ok(summary.includes('## Crux CI — PASS'));
    assert.ok(summary.includes('Safety Guardrails'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('crux ci: blocks missing PR prefix and enforces [REFACTOR] file lock', async () => {
  const missingPrefix = await runCruxCi({
    projectDir: TS_EXAMPLE,
    appPath: TS_COMPILED_APP,
    prTitle: 'refactor: forgot bracket prefix',
    changedFiles: ['src/syncs/ticket_syncs.ts'],
    seeds: 20,
    skipBoard: true,
    env: {},
  });
  assert.equal(missingPrefix.passed, false);
  assert.ok(missingPrefix.errors.some((e) => e.includes('PR title must start with')));

  const lockedTestEdit = await runCruxCi({
    projectDir: TS_EXAMPLE,
    appPath: TS_COMPILED_APP,
    prTitle: '[REFACTOR] Touch forbidden test file',
    changedFiles: ['src/syncs/ticket_syncs.ts', 'tests/ticket.test.ts'],
    seeds: 20,
    skipBoard: true,
    env: {},
  });
  assert.equal(lockedTestEdit.passed, false);
  assert.ok(lockedTestEdit.prContract && !lockedTestEdit.prContract.passed);
});

test('crux ci: runs cross-commit Behavioral Diff automatically on GitHub [REFACTOR] PR', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-ci-git-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'src', 'laws'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'src', 'syncs'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'syncs', 'counter.ts'),
      'export function next(n: number): number { return n + 1; }\n',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'harness.mjs'),
      `export function createSimulatableSystem() {
        return {
          name: 'mini-ci',
          initWorld: () => ({ count: 0 }),
          generateActions: () => [
            { label: 'cross', principal: { actor: 'user', userId: 'u', orgId: 'orgB', role: 'owner' } },
            { label: 'viewer', principal: { actor: 'user', userId: 'v', orgId: 'orgA', role: 'viewer' } },
            {
              label: 'agent',
              principal: { actor: 'agent', agentId: 'a', delegatedBy: 'u', orgId: 'orgA', scopes: [] },
            },
            { label: 'wh', principal: { actor: 'webhook', provider: 'stripe', verifiedSignature: false } },
          ],
          describeAction: (a) => a.label,
          step: (w, a) => ({ outcome: a.label === 'cross' ? 'denied' : 'ok' }),
          reconcile: () => 0,
          isSettled: () => true,
          observableSummary: (w) => String(w.count),
          laws: [{
            name: 'non_neg',
            kind: 'safety',
            description: 'count>=0',
            check: (w) => w.count >= 0 || 'neg',
          }],
        };
      }\n`,
    );

    git(tmpDir, 'init -b main');
    git(tmpDir, 'config user.name "Test"');
    git(tmpDir, 'config user.email "test@example.com"');
    git(tmpDir, 'add -A && git commit -m "base"');

    // Create feature branch with a pure comment-only refactor in src/syncs/counter.ts
    git(tmpDir, 'checkout -b refactor-counter');
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'syncs', 'counter.ts'),
      '// Refactored comment\nexport function next(n: number): number { return n + 1; }\n',
    );
    git(tmpDir, 'add -A && git commit -m "refactor"');

    const evtFile = path.join(tmpDir, 'pr-event.json');
    fs.writeFileSync(
      evtFile,
      JSON.stringify({
        pull_request: {
          title: '[REFACTOR] Clean up counter',
          number: 7,
          base: { ref: 'main' },
        },
      }),
    );

    const report = await runCruxCi({
      projectDir: tmpDir,
      harnessPath: 'src/harness.mjs',
      buildCmd: 'true',
      seeds: 20,
      skipBoard: true,
      env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: evtFile },
    });

    assert.equal(report.passed, true, `Errors: ${report.errors.join('; ')}`);
    assert.equal(report.prType, 'REFACTOR');
    assert.equal(report.behavioralDiffEmpty, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
