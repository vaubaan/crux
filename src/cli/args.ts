/**
 * CLI argument parser, path/language resolution helpers, and usage text for `crux`.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SupportedLang } from '../tools/polyglot-linter.js';

export interface ParsedCliArgs {
  readonly positional: string[];
  readonly flags: Record<string, string | boolean>;
  readonly multiFlags: Record<string, string[]>;
}

/** Parses `--flag value`, `--flag=value`, boolean `--flag`, and positional args. */
export function parseArgs(argv: string[]): ParsedCliArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multiFlags: Record<string, string[]> = {};

  const recordValue = (key: string, val: string) => {
    flags[key] = val;
    if (!multiFlags[key]) multiFlags[key] = [];
    multiFlags[key]!.push(val);
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        recordValue(arg.slice(2, eqIdx), arg.slice(eqIdx + 1));
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          recordValue(key, next);
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }

  return { positional, flags, multiFlags };
}

export function resolveLangs(raw: string | boolean | undefined): SupportedLang[] {
  if (!raw || raw === true || raw === 'ts') return ['ts'];
  if (raw === 'all') return ['ts', 'python', 'rust'];
  if (raw === 'python' || raw === 'py') return ['python'];
  if (raw === 'rust' || raw === 'rs') return ['rust'];
  throw new Error(`Unsupported --lang "${raw}". Expected ts | python | rust | all.`);
}

export function resolveHarnessPath(harnessArg: string, projectDirArg?: string): string {
  if (path.isAbsolute(harnessArg)) return harnessArg;
  if (projectDirArg) {
    const fromProject = path.resolve(projectDirArg, harnessArg);
    if (fs.existsSync(fromProject)) return fromProject;
    const fromCwd = path.resolve(harnessArg);
    if (fs.existsSync(fromCwd)) return fromCwd;
    return fromProject;
  }
  return path.resolve(harnessArg);
}

export function printHelp(): void {
  const lines = [
    'crux v3.0.0 (alias: cx) — Review the crux. Prove the rest.',
    'Polyglot Post-AI Multi-Cloud Architecture & Verification CLI (TS / Python / Rust)',
    '',
    'Usage:',
    '  crux ci [projectDir] [--app <relPath>] [--src-dir <relDir>] [--exclude <pat>]...',
    '      [--lang auto|ts|python|rust] [--git-base <ref>] [--build-cmd "..."] [--seeds N]',
    '      [--pr-title "<title>"] [--board-out <path>] [--no-board] [--auto-merge-refactor]',
    '      All-in-one CI runner: Guardrails + PR Locks + Chaos DST + Diff + Board + Auto-Merge',
    '  crux init <targetDir> [--lang ts|python|rust] [--name <name>]',
    '      Bootstrap a 6-folder Normal Form project with createCruxApp',
    '  crux lint <projectDir> [--lang auto|ts|python|rust|all]',
    '      [--src-dir <relDir>] [--exclude <pattern>]... [--allow-cli-main]',
    '      Gate 1a: Native AST/Lexical Linter (ARCH-000..011)',
    '  crux pr-check --type <TYPE> --files <a,b> (or --git-base main) [--src-dir <relDir>]',
    '      Gate 1b: Polyglot Anti-Reward-Hacking PR Contract Gate',
    '  crux verify [projectDir] [--lang ts|python|rust|all] [--app <relPath>] [--harness <path>]',
    '      [--variant <name>] [--seeds N] [--buggy]',
    '      Gate 2: In-Memory Chaos DST & Law Prover',
    '  crux diff [projectDir] [--git-base <ref> (--app <relPath> | --harness <relPath>)]',
    '      [--build-cmd "..."] [--lang ts|python|rust|all] [--app <path>] [--harness <path>]',
    '      [--base-harness <path>] [--mode refactor|behavior-change] [--depth N]',
    '      [--max-states N] [--require-empty]',
    '      Gate 3a: Behavioral Diff (proves Diff == ∅ across commits or variants)',
    '  crux elicit [projectDir] [--lang ts|python|rust|all] [--app <path>] [--harness <path>]',
    '      [--max-scenarios N]',
    '      Gate 3b: Domain-Agnostic Ambiguous Scenario Elicitation',
    '  crux board [projectDir] [--app <relPath>] [--git-base <ref>] [--build-cmd "..."]',
    '      [--out <path>] [--seeds N] [--depth N] [--max-states N]',
    '      Turnkey Self-Contained Review Board (SVG Topology, Security Matrix PR Diff & Laws)',
    '  crux metrics',
    '      Print unified TS + Python + Rust Quality Metrics Dashboard',
    '',
  ];
  console.log(lines.join('\n'));
}
