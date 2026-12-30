import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  computeBehavioralDiff,
  type BehavioralDiffReport,
  type SimulatableSystem,
} from './dst-engine.js';

import type { CruxApp } from '../core/runtime.js';

let dynamicImportSeq = 0;

export function isSimulatableSystem(val: unknown): val is SimulatableSystem<unknown, unknown> {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.initWorld === 'function' &&
    typeof obj.generateActions === 'function' &&
    typeof obj.step === 'function' &&
    Array.isArray(obj.laws)
  );
}

export function isCruxApp(val: unknown): val is CruxApp<unknown, string> {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.dispatch === 'function' &&
    typeof obj.toSimulatableSystem === 'function' &&
    typeof obj.evaluatePolicyMatrix === 'function' &&
    typeof obj.exportBoardSnapshot === 'function'
  );
}

/**
 * Dynamically imports a compiled CruxApp module (`app`, `createApp()`, `create*App()`, or `default`).
 */
export async function loadTsCruxApp(
  appPath: string,
  opts: Record<string, unknown> = {},
): Promise<CruxApp<unknown, string>> {
  if (!fs.existsSync(appPath)) {
    throw new Error(`Crux app module not found: "${appPath}"`);
  }
  const cacheBust = `?crux_app=${Date.now()}_${++dynamicImportSeq}`;
  const mod = (await import(`${pathToFileURL(appPath).href}${cacheBust}`)) as Record<string, unknown>;

  for (const name of ['app', 'createApp', 'default']) {
    const entry = mod[name];
    if (isCruxApp(entry)) return entry;
    if (typeof entry === 'function') {
      const candidate = (entry as (o: Record<string, unknown>) => unknown)(opts);
      if (isCruxApp(candidate)) return candidate;
    }
  }

  for (const [key, value] of Object.entries(mod)) {
    if (key !== 'createCruxApp' && /^create.*App$/i.test(key) && typeof value === 'function') {
      const candidate = (value as (o: Record<string, unknown>) => unknown)(opts);
      if (isCruxApp(candidate)) return candidate;
    }
  }

  throw new Error(
    `App module "${appPath}" does not export a CruxApp or factory ` +
      '(expected app, createApp, create*App, or default export).',
  );
}

/**
 * Dynamically imports an external ESM/JS TypeScript harness or CruxApp module
 * and resolves a `SimulatableSystem` from `createSimulatableSystem`, `createSystem`,
 * `create*System`, `system`, `app`, `createApp`, or `default` exports.
 */
export async function loadTsHarnessSystem(
  harnessPath: string,
  opts: Record<string, unknown> = {},
  preferredExports: readonly string[] = [],
): Promise<SimulatableSystem<unknown, unknown>> {
  if (!fs.existsSync(harnessPath)) {
    throw new Error(`External harness file not found: "${harnessPath}"`);
  }
  const cacheBust = `?crux_load=${Date.now()}_${++dynamicImportSeq}`;
  const mod = (await import(`${pathToFileURL(harnessPath).href}${cacheBust}`)) as Record<
    string,
    unknown
  >;

  const unwrap = (val: unknown): SimulatableSystem<unknown, unknown> | undefined => {
    if (isSimulatableSystem(val)) return val;
    if (isCruxApp(val)) return val.toSimulatableSystem() as SimulatableSystem<unknown, unknown>;
    return undefined;
  };

  for (const name of preferredExports) {
    const entry = mod[name];
    const direct = unwrap(entry);
    if (direct) return direct;
    if (typeof entry === 'function') {
      const candidate = unwrap((entry as (o: Record<string, unknown>) => unknown)(opts));
      if (candidate) return candidate;
    }
  }

  const defaultExports = [
    'createSimulatableSystem',
    'createSystem',
    'app',
    'createApp',
    'default',
    'system',
  ];
  for (const name of defaultExports) {
    const entry = mod[name];
    const direct = unwrap(entry);
    if (direct) return direct;
    if (typeof entry === 'function') {
      const candidate = unwrap((entry as (o: Record<string, unknown>) => unknown)(opts));
      if (candidate) return candidate;
    }
  }

  for (const [key, value] of Object.entries(mod)) {
    const matchesFactory = /^create.*System$/i.test(key) || /^create.*App$/i.test(key);
    if (key !== 'createCruxApp' && matchesFactory && typeof value === 'function') {
      const candidate = unwrap((value as (o: Record<string, unknown>) => unknown)(opts));
      if (candidate) return candidate;
    }
  }

  throw new Error(
    `Harness/App module "${harnessPath}" does not export a SimulatableSystem, CruxApp, ` +
      'or factory (expected createSimulatableSystem, createSystem, app, createApp, system, ' +
      'or default export).',
  );
}

export interface GitBehavioralDiffOptions {
  /** Repository directory (defaults to process.cwd()). */
  readonly projectDir?: string;
  /** Git ref to diff against (e.g. "main", "HEAD~1", commit SHA). */
  readonly baseRef: string;
  /** Relative path from projectDir to the harness module (e.g. "dist/src/harness.js" or "harness.mjs"). */
  readonly harnessRelPath: string;
  /** Optional build command executed in the base archive and candidate project before importing. */
  readonly buildCmd?: string;
  /** Max BFS exploration depth (default: 3). */
  readonly maxDepth?: number;
  /** Max unique canonical states explored (default: 80). */
  readonly maxStates?: number;
  /** Optional arguments forwarded to the harness factory function. */
  readonly harnessOptions?: Record<string, unknown>;
}

export interface GitBehavioralDiffResult {
  readonly projectDir: string;
  readonly baseRef: string;
  readonly baseCommit: string;
  readonly headRef: string;
  readonly harnessRelPath: string;
  readonly diff: BehavioralDiffReport;
}

function runGit(args: string[], cwd: string): string {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || '').trim();
    throw new Error(`git ${args.join(' ')} failed in "${cwd}": ${detail}`);
  }
  return res.stdout.trim();
}

function symlinkNodeModulesIfNeeded(srcDir: string, dstDir: string): void {
  const srcNm = path.join(srcDir, 'node_modules');
  const dstNm = path.join(dstDir, 'node_modules');
  if (fs.existsSync(srcNm) && !fs.existsSync(dstNm)) {
    fs.symlinkSync(srcNm, dstNm, 'dir');
  }
}

export function maybeBuildProject(
  dir: string,
  archiveRootDir: string,
  targetRelPath: string,
  buildCmd?: string,
): void {
  if (buildCmd) {
    const res = spawnSync(buildCmd, { cwd: dir, shell: true, encoding: 'utf8' });
    if (res.status !== 0) {
      throw new Error(
        `Build command "${buildCmd}" failed in "${dir}" (exit ${res.status}):\n${res.stdout}\n${res.stderr}`,
      );
    }
    return;
  }

  const normRel = targetRelPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const hasTsConfig = fs.existsSync(path.join(dir, 'tsconfig.json'));
  const looksLikeCompiledDist =
    (normRel.startsWith('dist/') || normRel.includes('/dist/')) && /\.(m?js|cjs)$/.test(normRel);

  if (hasTsConfig && looksLikeCompiledDist) {
    const localTsc = path.join(dir, 'node_modules', '.bin', 'tsc');
    const rootTsc = path.join(archiveRootDir, 'node_modules', '.bin', 'tsc');
    const kitTsc = path.resolve(import.meta.dirname, '..', '..', '..', 'node_modules', '.bin', 'tsc');

    const res = fs.existsSync(localTsc)
      ? spawnSync(localTsc, ['-p', 'tsconfig.json'], { cwd: dir, encoding: 'utf8' })
      : fs.existsSync(rootTsc)
        ? spawnSync(rootTsc, ['-p', 'tsconfig.json'], { cwd: dir, encoding: 'utf8' })
        : fs.existsSync(kitTsc)
          ? spawnSync(kitTsc, ['-p', 'tsconfig.json'], { cwd: dir, encoding: 'utf8' })
          : spawnSync('npx', ['--no-install', 'tsc', '-p', 'tsconfig.json'], {
              cwd: dir,
              encoding: 'utf8',
            });

    if (res.status !== 0) {
      throw new Error(
        `Auto-build (tsc) failed in "${dir}" (exit ${res.status}):\n${res.stdout}\n${res.stderr}`,
      );
    }
  }
}

export interface GitBaseArchiveContext {
  readonly realProjectDir: string;
  readonly baseProjectDir: string;
  readonly baseCommit: string;
  readonly headRef: string;
  readonly targetRelPath: string;
  readonly baseTargetPath: string;
  readonly headTargetPath: string;
}

/**
 * Extracts `<baseRef>` via `git archive` into a clean temp dir, symlinks `node_modules`,
 * auto-builds both base & candidate when needed, invokes `callback`, and guarantees cleanup.
 */
export async function withGitBaseArchive<T>(
  options: {
    readonly projectDir?: string;
    readonly baseRef: string;
    readonly targetRelPath: string;
    readonly buildCmd?: string;
  },
  callback: (ctx: GitBaseArchiveContext) => Promise<T>,
): Promise<T> {
  const projectDir = path.resolve(options.projectDir ?? process.cwd());
  if (!fs.existsSync(projectDir)) {
    throw new Error(`Project directory not found: "${projectDir}"`);
  }

  const gitRootRaw = runGit(['rev-parse', '--show-toplevel'], projectDir);
  const gitRoot = fs.realpathSync(gitRootRaw);
  const realProjectDir = fs.realpathSync(projectDir);
  const relPrefix = path.relative(gitRoot, realProjectDir);
  if (relPrefix.startsWith('..')) {
    throw new Error(`Project directory "${projectDir}" is outside git repository "${gitRoot}".`);
  }

  const baseFullSha = runGit(['rev-parse', '--verify', `${options.baseRef}^{commit}`], gitRoot);
  const baseCommit = baseFullSha.slice(0, 10);

  let headRef = 'WORKTREE';
  const headRes = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: gitRoot,
    encoding: 'utf8',
  });
  if (headRes.status === 0 && headRes.stdout.trim()) {
    headRef = headRes.stdout.trim();
  }

  const targetRelPath = path.isAbsolute(options.targetRelPath)
    ? path.relative(
        realProjectDir,
        fs.existsSync(options.targetRelPath) ? fs.realpathSync(options.targetRelPath) : options.targetRelPath,
      )
    : options.targetRelPath.replace(/^\.\//, '');

  if (targetRelPath.startsWith('..')) {
    throw new Error(
      `Module path "${options.targetRelPath}" must be inside project directory "${projectDir}".`,
    );
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-git-base-'));
  try {
    const archiveDir = path.join(tmpRoot, 'repo');
    const tarPath = path.join(tmpRoot, 'base.tar');
    fs.mkdirSync(archiveDir, { recursive: true });

    const archiveRes = spawnSync(
      'git',
      ['archive', '--format=tar', '-o', tarPath, baseFullSha],
      { cwd: gitRoot, encoding: 'utf8' },
    );
    if (archiveRes.status !== 0) {
      throw new Error(
        `git archive failed for "${options.baseRef}": ${(archiveRes.stderr || archiveRes.stdout).trim()}`,
      );
    }

    const untarRes = spawnSync('tar', ['-xf', tarPath, '-C', archiveDir], { encoding: 'utf8' });
    if (untarRes.status !== 0) {
      throw new Error(
        `tar extraction failed for "${options.baseRef}": ${(untarRes.stderr || untarRes.stdout).trim()}`,
      );
    }
    fs.rmSync(tarPath, { force: true });

    const baseProjectDir = relPrefix ? path.join(archiveDir, relPrefix) : archiveDir;
    if (!fs.existsSync(baseProjectDir)) {
      throw new Error(
        `Directory "${relPrefix || '.'}" does not exist in git base ref "${options.baseRef}".`,
      );
    }

    // Reuse existing node_modules via symlink so tsc / build runs offline in < 2s
    symlinkNodeModulesIfNeeded(realProjectDir, baseProjectDir);
    if (gitRoot !== realProjectDir) {
      symlinkNodeModulesIfNeeded(gitRoot, archiveDir);
    }

    // Build base archive and candidate project (when --build-cmd or dist/*.js + tsconfig.json)
    maybeBuildProject(baseProjectDir, archiveDir, targetRelPath, options.buildCmd);
    maybeBuildProject(realProjectDir, gitRoot, targetRelPath, options.buildCmd);

    return await callback({
      realProjectDir,
      baseProjectDir,
      baseCommit,
      headRef,
      targetRelPath: targetRelPath.replace(/\\/g, '/'),
      baseTargetPath: path.resolve(baseProjectDir, targetRelPath),
      headTargetPath: path.resolve(realProjectDir, targetRelPath),
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

/**
 * Turnkey Cross-Commit Behavioral Diff (`crux diff --git-base <ref>`).
 * Extracts `<baseRef>` via `git archive` into an isolated temp directory, symlinks `node_modules`
 * for instant offline builds, auto-compiles if needed, dynamically imports BOTH harnesses/apps,
 * computes `computeBehavioralDiff`, and always cleans up the temp directory.
 */
export async function runGitBehavioralDiff(
  options: GitBehavioralDiffOptions,
): Promise<GitBehavioralDiffResult> {
  return withGitBaseArchive(
    {
      projectDir: options.projectDir,
      baseRef: options.baseRef,
      targetRelPath: options.harnessRelPath,
      buildCmd: options.buildCmd,
    },
    async (ctx) => {
      const baseSys = await loadTsHarnessSystem(
        ctx.baseTargetPath,
        { ...(options.harnessOptions ?? {}), mode: 'base' },
        ['createBaseSystem', 'baseSystem'],
      );
      const candSys = await loadTsHarnessSystem(
        ctx.headTargetPath,
        { ...(options.harnessOptions ?? {}), mode: 'candidate' },
        ['createCandidateSystem', 'candidateSystem'],
      );

      const diff = computeBehavioralDiff(baseSys, candSys, {
        maxDepth: options.maxDepth ?? 3,
        maxStates: options.maxStates ?? 80,
      });

      return {
        projectDir: ctx.realProjectDir,
        baseRef: options.baseRef,
        baseCommit: ctx.baseCommit,
        headRef: ctx.headRef,
        harnessRelPath: ctx.targetRelPath,
        diff,
      };
    },
  );
}
