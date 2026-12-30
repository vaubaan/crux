/**
 * Gate 1a — TypeScript AST Purity, Secrets, PII, Boundary & Law Readability Linter.
 * Uses the TypeScript Compiler API to enforce the 6-folder Normal Form (ARCH-000..011).
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {
  classifyZone,
  getLineCol,
  isAllowedRootEntryFile,
  isExcludedPath,
  normalizeSrcDir,
  walkTsFiles,
} from './linter/path-utils.js';
import {
  checkImportBoundaries,
  checkPurityAndSecurityNode,
  getModuleSpecifierNode,
  type FileLintContext,
} from './linter/boundary-rules.js';
import {
  APP_MAX_LINES,
  checkLawReadabilityNode,
  checkThinCompositionRootNode,
  countNonEmptyCodeLines,
  type DiagEmitter,
} from './linter/readability-gates.js';

export { isExcludedPath, normalizeSrcDir };

export interface LintDiagnostic {
  file: string;
  line: number;
  col: number;
  rule: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface LintReport {
  rootDir: string;
  srcDir: string;
  filesChecked: number;
  diagnostics: LintDiagnostic[];
  passed: boolean;
}

export interface ArchLintOptions {
  /** Relative source directory inside projectRoot (default: "src", e.g. "src/crux"). */
  srcDir?: string;
  /** Substring or glob patterns to exclude from linting. */
  exclude?: readonly string[];
}

function checkContractAndWidgetMetadata(
  zoneRel: string,
  relPath: string,
  flags: {
    hasFieldClassifications: boolean;
    hasAllowedDomains: boolean;
    hasTextFallbackTrue: boolean;
  },
  diagnostics: LintDiagnostic[],
): void {
  if (
    zoneRel.startsWith('clouds/') &&
    zoneRel.endsWith('/contract.ts') &&
    !flags.hasFieldClassifications
  ) {
    diagnostics.push({
      file: relPath,
      line: 1,
      col: 1,
      rule: 'ARCH-007',
      severity: 'error',
      message:
        `Cloud contract "${relPath}" must export FIELD_CLASSIFICATIONS ` +
        'tagging fields as public | internal | pii | secret.',
    });
  }

  const isWidgetFile =
    zoneRel.startsWith('surface/widgets/') &&
    (zoneRel.endsWith('.widget.ts') || zoneRel.endsWith('_widget.ts'));
  if (!isWidgetFile) return;

  if (!flags.hasAllowedDomains) {
    diagnostics.push({
      file: relPath,
      line: 1,
      col: 1,
      rule: 'ARCH-008',
      severity: 'error',
      message:
        `MCP Widget "${relPath}" must explicitly declare an allowedDomains CSP array ` +
        '(empty [] for zero network access).',
    });
  }
  if (!flags.hasTextFallbackTrue) {
    diagnostics.push({
      file: relPath,
      line: 1,
      col: 1,
      rule: 'ARCH-008',
      severity: 'error',
      message:
        `MCP Widget "${relPath}" must set hasTextFallback: true for headless/CLI MCP clients.`,
    });
  }
}

function lintSingleFile(
  absFile: string,
  resolvedRoot: string,
  srcDirAbs: string,
  srcDirRel: string,
  diagnostics: LintDiagnostic[],
): void {
  const relPath = path.relative(resolvedRoot, absFile).replace(/\\/g, '/');
  const zoneRel = path.relative(srcDirAbs, absFile).replace(/\\/g, '/');
  const zone = classifyZone(zoneRel);
  const content = fs.readFileSync(absFile, 'utf8');
  const sf = ts.createSourceFile(relPath, content, ts.ScriptTarget.ES2022, true);

  const addDiag: DiagEmitter = (node, rule, message, severity = 'error') => {
    const { line, col } = getLineCol(sf, node.getStart(sf));
    diagnostics.push({ file: relPath, line, col, rule, severity, message });
  };

  const ctx: FileLintContext = {
    absFile,
    srcDirAbs,
    srcDirRel,
    relPath,
    zoneRel,
    zone,
    isAppFile: zoneRel === 'app.ts',
    isTelemetryFile: zoneRel === 'platform/telemetry.ts',
    isTestFile: /\.(test|spec)\.ts$/.test(zoneRel),
    addDiag,
  };

  if (zone === 'other' && !isAllowedRootEntryFile(zoneRel)) {
    diagnostics.push({
      file: relPath,
      line: 1,
      col: 1,
      rule: 'ARCH-012',
      severity: 'error',
      message:
        `ARCH-012: Unclassified source file "${relPath}" is outside the 6 Crux drawers ` +
        '(platform/, clouds/, syncs/, domain/, laws/, surface/, workers/) and root entry files ' +
        '(app.ts, harness.ts, index.ts). Move it into the proper drawer or pass --exclude.',
    });
  }

  if (ctx.isAppFile) {
    const appCodeLines = countNonEmptyCodeLines(sf, sf);
    if (appCodeLines > APP_MAX_LINES) {
      diagnostics.push({
        file: relPath,
        line: 1,
        col: 1,
        rule: 'ARCH-011',
        severity: 'error',
        message:
          `ARCH-011: Composition Root "${relPath}" has ${appCodeLines} non-empty code lines ` +
          `(max ${APP_MAX_LINES}). Keep src/app.ts a thin wiring manifest; ` +
          'move syncs to src/syncs/ and simulation helpers to src/harness.ts.',
      });
    }
  }

  const metaFlags = {
    hasFieldClassifications: false,
    hasAllowedDomains: false,
    hasTextFallbackTrue: false,
  };

  const visit = (node: ts.Node, cfDepth: number) => {
    const moduleSpec = getModuleSpecifierNode(node);
    if (moduleSpec) checkImportBoundaries(node, moduleSpec.text, ctx);

    checkPurityAndSecurityNode(node, ctx);

    // ARCH-007: FIELD_CLASSIFICATIONS export in clouds/*/contract.ts
    if (
      zoneRel.endsWith('/contract.ts') &&
      ts.isVariableStatement(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === 'FIELD_CLASSIFICATIONS') {
          metaFlags.hasFieldClassifications = true;
        }
      }
    }

    // ARCH-008: CSP allowedDomains & hasTextFallback in widgets
    if (
      (zoneRel.endsWith('.widget.ts') || zoneRel.endsWith('_widget.ts')) &&
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name)
    ) {
      const init =
        ts.isAsExpression(node.initializer) || ts.isSatisfiesExpression(node.initializer)
          ? node.initializer.expression
          : node.initializer;
      if (node.name.text === 'allowedDomains' && ts.isArrayLiteralExpression(init)) {
        metaFlags.hasAllowedDomains = true;
      }
      if (node.name.text === 'hasTextFallback' && init.kind === ts.SyntaxKind.TrueKeyword) {
        metaFlags.hasTextFallbackTrue = true;
      }
    }

    const nextCfDepth =
      zone === 'laws' ? checkLawReadabilityNode(node, sf, relPath, cfDepth, addDiag) : cfDepth;
    if (ctx.isAppFile) checkThinCompositionRootNode(node, relPath, addDiag);

    ts.forEachChild(node, (child) => visit(child, nextCfDepth));
  };

  visit(sf, 0);
  checkContractAndWidgetMetadata(zoneRel, relPath, metaFlags, diagnostics);
}

/**
 * Runs Gate 1a TypeScript AST linting on `projectRoot`.
 * Fails closed (`ARCH-000`) when zero source files match.
 */
export function runArchLint(projectRoot: string, options: ArchLintOptions = {}): LintReport {
  const resolvedRoot = path.resolve(projectRoot);
  const srcDirRel = normalizeSrcDir(options.srcDir);
  const srcDirAbs = srcDirRel === '.' ? resolvedRoot : path.join(resolvedRoot, srcDirRel);
  const files = walkTsFiles(srcDirAbs).filter((absFile) => {
    const relPath = path.relative(resolvedRoot, absFile).replace(/\\/g, '/');
    const zoneRel = path.relative(srcDirAbs, absFile).replace(/\\/g, '/');
    return !isExcludedPath(relPath, zoneRel, options.exclude);
  });
  const diagnostics: LintDiagnostic[] = [];

  if (files.length === 0) {
    diagnostics.push({
      file: srcDirRel,
      line: 1,
      col: 1,
      rule: 'ARCH-000',
      severity: 'error',
      message:
        `Zero source files matched under "${srcDirRel}" ` +
        '(fail-closed: verify --src-dir / --exclude or add TypeScript source files).',
    });
    return {
      rootDir: resolvedRoot,
      srcDir: srcDirRel,
      filesChecked: 0,
      diagnostics,
      passed: false,
    };
  }

  for (const absFile of files) {
    lintSingleFile(absFile, resolvedRoot, srcDirAbs, srcDirRel, diagnostics);
  }

  return {
    rootDir: resolvedRoot,
    srcDir: srcDirRel,
    filesChecked: files.length,
    diagnostics,
    passed: files.length > 0 && diagnostics.filter((d) => d.severity === 'error').length === 0,
  };
}
