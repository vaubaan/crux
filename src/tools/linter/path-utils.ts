/**
 * Path normalization, glob exclusion, zone classification, and AST location helpers
 * shared across the TypeScript and Polyglot architectural linters.
 */
import fs from 'node:fs';
import path from 'node:path';
import type ts from 'typescript';

export type Zone =
  | 'platform'
  | 'clouds'
  | 'syncs'
  | 'domain'
  | 'laws'
  | 'surface'
  | 'workers'
  | 'other';

export function normalizeSrcDir(srcDir?: string): string {
  if (!srcDir) return 'src';
  const cleaned = srcDir
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  return cleaned === '' ? '.' : cleaned;
}

function globToRegExp(pattern: string): RegExp {
  let out = '^';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      out += '[^/]';
      i += 1;
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  out += '$';
  return new RegExp(out);
}

export function isExcludedPath(
  relPath: string,
  zoneRel: string,
  excludes?: readonly string[],
): boolean {
  if (!excludes || excludes.length === 0) return false;
  const base = path.posix.basename(relPath);
  for (const raw of excludes) {
    const pat = raw.replace(/\\/g, '/').replace(/^\.\//, '').trim();
    if (!pat) continue;
    if (pat.includes('*') || pat.includes('?')) {
      const re = globToRegExp(pat);
      if (re.test(relPath) || re.test(zoneRel) || (!pat.includes('/') && re.test(base))) {
        return true;
      }
    } else if (relPath.includes(pat) || zoneRel.includes(pat)) {
      return true;
    }
  }
  return false;
}

export function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

export function classifyZone(zoneRel: string): Zone {
  const norm = zoneRel.replace(/\\/g, '/');
  if (norm.startsWith('platform/')) return 'platform';
  if (norm.startsWith('clouds/')) return 'clouds';
  if (norm.startsWith('syncs/')) return 'syncs';
  if (norm.startsWith('domain/')) return 'domain';
  if (norm.startsWith('laws/')) return 'laws';
  if (norm.startsWith('surface/')) return 'surface';
  if (norm.startsWith('workers/')) return 'workers';
  return 'other';
}

export function isAllowedServiceRolePath(zoneRel: string): boolean {
  return (
    zoneRel === 'platform/secrets.ts' ||
    /^workers\/reconciler([._/-].*)?\.ts$/.test(zoneRel) ||
    /^workers\/system[-_][^/]+\.ts$/.test(zoneRel)
  );
}

export function isAllowedRootEntryFile(zoneRel: string): boolean {
  return (
    zoneRel === 'app.ts' ||
    zoneRel === 'harness.ts' ||
    zoneRel === 'index.ts' ||
    /\.(test|spec)\.ts$/.test(zoneRel)
  );
}

export function isAllowedIoPath(zoneRel: string, zone: Zone, isTestFile: boolean): boolean {
  if (zone === 'platform' || isTestFile) return true;
  return /^clouds\/[^/]+\/adapter(?:\/|\.[cm]?[jt]s)$/.test(zoneRel);
}

export function getLineCol(sf: ts.SourceFile, pos: number): { line: number; col: number } {
  const lc = sf.getLineAndCharacterOfPosition(pos);
  return { line: lc.line + 1, col: lc.character + 1 };
}
