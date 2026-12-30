import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  isExcludedPath,
  normalizeSrcDir,
  runArchLint,
  type ArchLintOptions,
  type LintDiagnostic,
} from './ast-linter.js';

export type SupportedLang = 'ts' | 'python' | 'rust';

export interface PolyglotLintOptions extends ArchLintOptions {
  /** Rust-only opt-in: allow println!/eprintln! in src/main.rs CLI entrypoints. */
  allowCliMain?: boolean;
}

export interface PolyglotLintReport {
  rootDir: string;
  srcDir: string;
  languagesChecked: SupportedLang[];
  filesChecked: number;
  diagnostics: Array<LintDiagnostic & { language: SupportedLang | 'polyglot' }>;
  passed: boolean;
}

const KIT_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

function detectLanguages(projectRoot: string, options: ArchLintOptions = {}): SupportedLang[] {
  const srcDirRel = normalizeSrcDir(options.srcDir);
  const srcDirAbs = srcDirRel === '.' ? projectRoot : path.join(projectRoot, srcDirRel);
  if (!fs.existsSync(srcDirAbs)) return [];
  const found = new Set<SupportedLang>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (
        ['node_modules', 'dist', 'target', '__pycache__', '.venv', 'venv'].includes(entry.name) ||
        entry.name.startsWith('.')
      ) {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const relPath = path.relative(projectRoot, full).replace(/\\/g, '/');
        const zoneRel = path.relative(srcDirAbs, full).replace(/\\/g, '/');
        if (isExcludedPath(relPath, zoneRel, options.exclude)) continue;
        if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) found.add('ts');
        else if (entry.name.endsWith('.py')) found.add('python');
        else if (entry.name.endsWith('.rs')) found.add('rust');
      }
    }
  };
  walk(srcDirAbs);
  return (['ts', 'python', 'rust'] as const).filter((l) => found.has(l));
}

function buildLinterCliArgs(projectRoot: string, options: PolyglotLintOptions): string[] {
  const args = [projectRoot, '--json'];
  if (options.srcDir) {
    args.push('--src-dir', normalizeSrcDir(options.srcDir));
  }
  for (const pat of options.exclude ?? []) {
    args.push('--exclude', pat);
  }
  if (options.allowCliMain) {
    args.push('--allow-cli-main');
  }
  return args;
}

function runPythonLinterSubprocess(
  projectRoot: string,
  options: PolyglotLintOptions,
): {
  filesChecked: number;
  diagnostics: LintDiagnostic[];
} {
  const script = path.join(KIT_ROOT, 'python', 'crux_py', 'ast_linter.py');
  const forwarded = buildLinterCliArgs(projectRoot, {
    srcDir: options.srcDir,
    exclude: options.exclude,
  });
  const cliArgs = [script, ...forwarded];
  const res = spawnSync('python3', cliArgs, { encoding: 'utf8' });
  if (res.error) {
    throw new Error(`Failed to invoke python3 AST linter: ${res.error.message}`);
  }
  if (!res.stdout.trim()) {
    throw new Error(`Python AST linter returned empty output (stderr: ${res.stderr})`);
  }
  const parsed = JSON.parse(res.stdout.trim()) as {
    filesChecked: number;
    diagnostics: LintDiagnostic[];
  };
  return { filesChecked: parsed.filesChecked, diagnostics: parsed.diagnostics };
}

function runRustLinterSubprocess(
  projectRoot: string,
  options: PolyglotLintOptions,
): {
  filesChecked: number;
  diagnostics: LintDiagnostic[];
} {
  const manifest = path.join(KIT_ROOT, 'rust', 'crux_rs', 'Cargo.toml');
  const bin = path.join(KIT_ROOT, 'rust', 'crux_rs', 'target', 'debug', 'crux-rs-lint');
  if (!fs.existsSync(bin)) {
    const build = spawnSync('cargo', ['build', '--manifest-path', manifest], { encoding: 'utf8' });
    if (build.status !== 0) {
      throw new Error(`Failed to compile crux-rs-lint: ${build.stderr}`);
    }
  }
  const res = spawnSync(bin, buildLinterCliArgs(projectRoot, options), { encoding: 'utf8' });
  if (res.error) {
    throw new Error(`Failed to invoke crux-rs-lint: ${res.error.message}`);
  }
  if (!res.stdout.trim()) {
    throw new Error(`Rust linter returned empty output (stderr: ${res.stderr})`);
  }
  const parsed = JSON.parse(res.stdout.trim()) as {
    filesChecked: number;
    diagnostics: LintDiagnostic[];
  };
  return { filesChecked: parsed.filesChecked, diagnostics: parsed.diagnostics };
}

/**
 * Unified Gate 1a Polyglot Linter:
 * Auto-detects TypeScript, Python, and Rust inside a project (or polyglot monorepo)
 * and runs the native AST/lexical analyzer for each language.
 * Fails closed (ARCH-000) whenever 0 source files match.
 */
export function runPolyglotArchLint(
  projectRoot: string,
  langFilter: 'auto' | SupportedLang | 'all' = 'auto',
  options: PolyglotLintOptions = {},
): PolyglotLintReport {
  const resolved = path.resolve(projectRoot);
  const srcDirRel = normalizeSrcDir(options.srcDir);
  const langs: SupportedLang[] =
    langFilter === 'auto' || langFilter === 'all'
      ? detectLanguages(resolved, options)
      : [langFilter];

  let filesChecked = 0;
  const diagnostics: Array<LintDiagnostic & { language: SupportedLang | 'polyglot' }> = [];

  if (langs.length === 0) {
    diagnostics.push({
      file: srcDirRel,
      line: 1,
      col: 1,
      rule: 'ARCH-000',
      severity: 'error',
      language: 'polyglot',
      message:
        `Zero source files matched under "${srcDirRel}" ` +
        '(fail-closed: verify --src-dir / --exclude or add source files).',
    });
    return {
      rootDir: resolved,
      srcDir: srcDirRel,
      languagesChecked: [],
      filesChecked: 0,
      diagnostics,
      passed: false,
    };
  }

  for (const lang of langs) {
    if (lang === 'ts') {
      const r = runArchLint(resolved, options);
      filesChecked += r.filesChecked;
      for (const d of r.diagnostics) diagnostics.push({ ...d, language: 'ts' });
    } else if (lang === 'python') {
      const r = runPythonLinterSubprocess(resolved, options);
      filesChecked += r.filesChecked;
      for (const d of r.diagnostics) diagnostics.push({ ...d, language: 'python' });
    } else if (lang === 'rust') {
      const r = runRustLinterSubprocess(resolved, options);
      filesChecked += r.filesChecked;
      for (const d of r.diagnostics) diagnostics.push({ ...d, language: 'rust' });
    }
  }

  if (filesChecked === 0 && !diagnostics.some((d) => d.rule === 'ARCH-000')) {
    diagnostics.push({
      file: srcDirRel,
      line: 1,
      col: 1,
      rule: 'ARCH-000',
      severity: 'error',
      language: 'polyglot',
      message: `Zero source files matched under "${srcDirRel}" (fail-closed: verify --src-dir / --exclude).`,
    });
  }

  return {
    rootDir: resolved,
    srcDir: srcDirRel,
    languagesChecked: langs,
    filesChecked,
    diagnostics,
    passed: filesChecked > 0 && diagnostics.filter((d) => d.severity === 'error').length === 0,
  };
}
