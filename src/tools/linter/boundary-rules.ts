/**
 * Import DAG, Container Boundary (ARCH-010), Purity (ARCH-001..004), and Secret Isolation
 * (ARCH-006) AST checks for the TypeScript architectural linter.
 */
import path from 'node:path';
import ts from 'typescript';
import { isAllowedIoPath, isAllowedServiceRolePath, type Zone } from './path-utils.js';
import type { DiagEmitter } from './readability-gates.js';

export const FORBIDDEN_SDK_IMPORTS = new Set([
  'stripe',
  '@supabase/supabase-js',
  '@mux/mux-node',
  'posthog-node',
  'axios',
  'node-fetch',
  'undici',
  'got',
  'ky',
  'pg',
  'mysql2',
  'prisma',
  '@prisma/client',
  'drizzle-orm',
  'ioredis',
  'redis',
  'mongodb',
  'firebase-admin',
  'fs',
  'node:fs',
  'fs/promises',
  'node:fs/promises',
  'http',
  'node:http',
  'https',
  'node:https',
]);

export function isForbiddenSdkImport(spec: string): boolean {
  return FORBIDDEN_SDK_IMPORTS.has(spec) || spec.startsWith('@aws-sdk/');
}

export interface FileLintContext {
  readonly absFile: string;
  readonly srcDirAbs: string;
  readonly srcDirRel: string;
  readonly relPath: string;
  readonly zoneRel: string;
  readonly zone: Zone;
  readonly isAppFile: boolean;
  readonly isTelemetryFile: boolean;
  readonly isTestFile: boolean;
  readonly addDiag: DiagEmitter;
}

export function getModuleSpecifierNode(node: ts.Node): ts.StringLiteral | undefined {
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
    return node.moduleSpecifier;
  }
  if (
    ts.isExportDeclaration(node) &&
    node.moduleSpecifier &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return node.moduleSpecifier;
  }
  return undefined;
}

/** Enforces ARCH-004, ARCH-005, ARCH-010, and ARCH-011 import boundary rules. */
export function checkImportBoundaries(
  node: ts.Node,
  spec: string,
  ctx: FileLintContext,
): void {
  const { absFile, srcDirAbs, relPath, zoneRel, zone, isAppFile, isTestFile, addDiag } = ctx;
  const resolvedFromSrc = spec.startsWith('.')
    ? path.relative(srcDirAbs, path.resolve(path.dirname(absFile), spec)).replace(/\\/g, '/')
    : spec;

  if (isAppFile && isForbiddenSdkImport(spec)) {
    addDiag(
      node,
      'ARCH-011',
      `ARCH-011: Direct I/O or external SDK import "${spec}" is forbidden in Composition Root ` +
        `"${relPath}" (must live in clouds/*/adapter.ts).`,
    );
  } else if (!isAppFile && !isAllowedIoPath(zoneRel, zone, isTestFile) && isForbiddenSdkImport(spec)) {
    const scopeLabel = zone === 'other' ? `"${relPath}"` : `${zone}/`;
    addDiag(
      node,
      'ARCH-004',
      `Impure I/O or external SDK import "${spec}" is forbidden inside ${scopeLabel} ` +
        '(must live in clouds/*/adapter.ts).',
    );
  }

  if (zone === 'syncs' || zone === 'domain') {
    if (resolvedFromSrc.includes('/adapter') || resolvedFromSrc.includes('/fake')) {
      addDiag(
        node,
        'ARCH-005',
        `${zone}/ must depend only on contract.ts, never on concrete adapter/fake ("${spec}").`,
      );
    }
    if (resolvedFromSrc.includes('platform/secrets')) {
      addDiag(
        node,
        'ARCH-005',
        `${zone}/ cannot import platform/secrets.ts ` +
          '(credentials belong strictly to platform/ and adapters).',
      );
    }
    if (resolvedFromSrc.startsWith('surface/')) {
      addDiag(node, 'ARCH-005', `${zone}/ cannot depend on surface/ ("${spec}").`);
    }
  }

  if (zone === 'domain' && resolvedFromSrc.startsWith('syncs/')) {
    addDiag(node, 'ARCH-005', `domain/ must stay pure and cannot import syncs/ ("${spec}").`);
  }

  if (zone === 'surface') {
    const normResolved = resolvedFromSrc.replace(/\\/g, '/').replace(/^\.\//, '');
    const targetsSyncs =
      normResolved === 'syncs' ||
      normResolved.startsWith('syncs/') ||
      normResolved.includes('/syncs/');
    const targetsAdapter = /^(?:.*\/)?clouds\/[^/]+\/adapter(?:\/|\.[cm]?[jt]s)?$/.test(
      normResolved,
    );
    if (targetsSyncs || targetsAdapter) {
      addDiag(
        node,
        'ARCH-010',
        `ARCH-010: src/surface/ cannot bypass the Composition Root by importing "${spec}" ` +
          'directly. Route commands through app.dispatch(...) in src/app.ts.',
      );
    }
  }

  if (zoneRel.startsWith('surface/widgets/')) {
    const hitsForbidden =
      resolvedFromSrc.startsWith('laws/') ||
      resolvedFromSrc.startsWith('syncs/') ||
      resolvedFromSrc.startsWith('platform/secrets') ||
      resolvedFromSrc.includes('/adapter');
    if (hitsForbidden) {
      addDiag(
        node,
        'ARCH-005',
        `MCP Widget "${relPath}" cannot import server/law/secret module "${spec}" ` +
          '(widgets must be stateless pure projections).',
      );
    }
  }
}

/** Enforces ARCH-001 (env), ARCH-002 (console), ARCH-003/004 (purity), and ARCH-006 (secrets). */
export function checkPurityAndSecurityNode(node: ts.Node, ctx: FileLintContext): void {
  const { srcDirRel, relPath, zoneRel, zone, isAppFile, isTelemetryFile, isTestFile, addDiag } = ctx;

  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'process' &&
    node.name.text === 'env' &&
    zoneRel !== 'platform/secrets.ts'
  ) {
    addDiag(
      node,
      'ARCH-001',
      `Direct process.env access is forbidden outside ${srcDirRel}/platform/secrets.ts ` +
        '(use scoped credentials injection).',
    );
  }

  if (
    !isTelemetryFile &&
    !isTestFile &&
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'console'
  ) {
    addDiag(
      node,
      'ARCH-002',
      `Imperative console.${node.name.text}() is forbidden in "${relPath}" ` +
        '(structured redacted logs must route through platform/telemetry.ts to prevent PII/secret leaks).',
    );
  }

  if (zone === 'syncs' || zone === 'domain') {
    checkDeterministicZoneNode(node, zone, addDiag);
  }

  if (
    !isAppFile &&
    !isAllowedIoPath(zoneRel, zone, isTestFile) &&
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'fetch'
  ) {
    const scopeLabel = zone === 'other' ? `"${relPath}"` : `${zone}/`;
    addDiag(
      node,
      'ARCH-004',
      `Direct fetch() call is forbidden inside ${scopeLabel} ` +
        '(route external calls via app.dispatch(...) and clouds/*/adapter.ts).',
    );
  }

  if (
    ts.isIdentifier(node) ||
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node)
  ) {
    if (/SERVICE_ROLE|serviceRoleKey|service_role_key/i.test(node.text)) {
      const isDefensiveStringInLaws =
        zone === 'laws' &&
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));
      if (!isAllowedServiceRolePath(zoneRel) && !isDefensiveStringInLaws) {
        addDiag(
          node,
          'ARCH-006',
          `Privileged Supabase SERVICE_ROLE reference is forbidden in "${relPath}" ` +
            '(restricted strictly to platform/secrets.ts, workers/reconciler*, and workers/system-*).',
        );
      }
    }
  }
}

function checkDeterministicZoneNode(
  node: ts.Node,
  zone: 'syncs' | 'domain',
  addDiag: DiagEmitter,
): void {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression)
  ) {
    const obj = node.expression.expression.text;
    const prop = node.expression.name.text;
    const isNondet =
      (obj === 'Date' && prop === 'now') ||
      (obj === 'Math' && prop === 'random') ||
      (obj === 'crypto' && prop === 'randomUUID');
    if (isNondet) {
      addDiag(
        node,
        'ARCH-003',
        `Nondeterministic call ${obj}.${prop}() is forbidden inside ${zone}/ ` +
          '(breaks DST replay & determinism).',
      );
    }
  }
  if (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'Date'
  ) {
    addDiag(
      node,
      'ARCH-003',
      `Nondeterministic "new Date()" is forbidden inside ${zone}/ ` +
        '(inject deterministic clock/step via context).',
    );
  }
}
