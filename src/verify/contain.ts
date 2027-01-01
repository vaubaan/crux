/**
 * Containment: is the code that matters actually inside the container?
 *
 * Two things are measured on the source tree, without running anything:
 *
 *   bypass  a file outside the verified zones (edge, or no zone at all) that imports
 *           the logic or the fakes directly, instead of going through the app
 *   share   how many source lines live in each zone, so that a codebase which keeps
 *           its logic in adapters and handlers shows up as such
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { languageOf, SOURCE_EXTENSION, type Lang } from './lang.js';
import { instrumentRust } from './rust.js';
import { classify, normalize, type CruxConfig, type Zone } from './zones.js';

const IMPORTS_PY = fileURLToPath(new URL('../../../python/verifier/imports.py', import.meta.url));
const SKIP = new Set(['node_modules', 'target', 'dist', 'build', '__pycache__', 'venv', 'env', 'crux-out']);
const OUTSIDE: readonly Zone[] = ['edge', 'unknown'];
const PROTECTED: readonly Zone[] = ['pure', 'sim'];

export interface Containment {
  /** "src/surface/http.ts imports src/actions/reserve.ts (pure)" */
  readonly bypass: string[];
  /**
   * A law that uses pure code: "src/laws/tickets.ts uses holdsSeat from src/domain/tickets.ts".
   * A mutant there changes the code and the law together, so the law cannot notice it.
   */
  readonly lawImports: string[];
  /** Non-blank source lines per zone. */
  readonly lines: Record<string, number>;
}

function sourceFiles(root: string, lang: Lang): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (SOURCE_EXTENSION[lang].test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(normalize(path.relative(root, full)));
    }
  };
  walk(root);
  return out.sort();
}

/** A file reached by an import, and the names taken from it ("*" for the whole module). */
interface Reach {
  readonly target: string;
  readonly names: string[];
}

/** Relative imports of a TypeScript file that survive compilation (type-only imports do not). */
function typescriptImports(root: string, file: string): Reach[] {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.ES2022, true);
  const found: { specifier: string; names: string[] }[] = [];
  const add = (specifier: ts.Expression | undefined, names: string[]): void => {
    if (specifier && ts.isStringLiteralLike(specifier) && specifier.text.startsWith('.')) found.push({ specifier: specifier.text, names });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const named = bindings && ts.isNamedImports(bindings) ? bindings.elements : undefined;
      const typeOnly = clause?.isTypeOnly || (clause && !clause.name && named && named.length > 0 && named.every((element) => element.isTypeOnly));
      if (!typeOnly) {
        const names = [
          ...(clause?.name ? ['default'] : []),
          ...(bindings && ts.isNamespaceImport(bindings) ? ['*'] : []),
          ...(named ?? []).filter((element) => !element.isTypeOnly).map((element) => (element.propertyName ?? element.name).text),
        ];
        add(node.moduleSpecifier, names.length > 0 ? names : ['*']);
      }
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      const clause = node.exportClause;
      const names = clause && ts.isNamedExports(clause) ? clause.elements.filter((element) => !element.isTypeOnly).map((element) => (element.propertyName ?? element.name).text) : ['*'];
      add(node.moduleSpecifier, names);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      add(node.arguments[0], ['*']);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const resolved: Reach[] = [];
  for (const { specifier, names } of found) {
    const wanted = path.resolve(path.dirname(path.join(root, file)), specifier);
    const tries = [wanted, wanted.replace(/\.js$/, '.ts'), wanted.replace(/\.mjs$/, '.mts'), `${wanted}.ts`, path.join(wanted, 'index.ts')];
    const hit = tries.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (hit) resolved.push({ target: normalize(path.relative(root, hit)), names });
  }
  return resolved;
}

function pythonImports(root: string, config: CruxConfig, files: string[]): Record<string, Reach[]> {
  const out: Record<string, Reach[]> = {};
  if (files.length === 0) return out;
  const src = path.dirname(path.join(root, config.apps[0]!.sim));
  const res = spawnSync(process.env.CRUX_PYTHON ?? 'python3', ['-I', '-B', IMPORTS_PY], {
    input: JSON.stringify({ src, files: files.map((file) => path.join(root, file)) }),
    encoding: 'utf8',
  });
  if (res.status !== 0) return out;
  const raw = JSON.parse(res.stdout) as Record<string, [string, string | null][]>;
  const fileOf = (module: string): string | undefined => {
    const base = path.join(src, ...module.split('.'));
    const hit = [`${base}.py`, path.join(base, '__init__.py')].find((candidate) => fs.existsSync(candidate));
    return hit === undefined ? undefined : normalize(path.relative(root, hit));
  };
  for (const file of files) {
    const reaches = new Map<string, Set<string>>();
    const reach = (target: string, name: string): void => {
      if (!reaches.has(target)) reaches.set(target, new Set());
      reaches.get(target)!.add(name);
    };
    for (const [module, name] of raw[path.join(root, file)] ?? []) {
      // `from a import b`: b is a submodule when a file holds it, a name of a otherwise.
      const submodule = name !== null && name !== '*' ? fileOf(`${module}.${name}`) : undefined;
      const parent = fileOf(module);
      if (submodule !== undefined) {
        reach(submodule, '*');
        if (parent !== undefined) reach(parent, '*'); // its __init__ runs as well
      } else if (parent !== undefined) {
        reach(parent, name ?? '*');
      }
    }
    out[file] = [...reaches].map(([target, names]) => ({ target, names: [...names] }));
  }
  return out;
}

/** A spec file that builds a law, and is not the file that wires the app. */
const LAW_FILE: Record<Lang, { law: RegExp; app: RegExp }> = {
  ts: { law: /\bdefineLaw\s*[<(]/, app: /\bdefineApp\s*[<(]/ },
  python: { law: /\blaw\s*\(/, app: /\bdefine_app\s*\(/ },
  rust: { law: /\bLaw\s*\{/, app: /\bApp\s*\{/ },
};

/**
 * A type cannot carry a mutant, a function or a constant can. TypeScript drops type-only
 * imports itself; in Python and Rust a CamelCase name is taken for a type.
 */
const isType = (name: string): boolean => /^[A-Z]/.test(name) && /[a-z]/.test(name);

function lawMessage(file: string, target: string, names: readonly string[], lang: Lang): string | undefined {
  const used = names.filter((name) => lang === 'ts' || !isType(name));
  if (used.length === 0) return undefined;
  const what = used.includes('*') ? 'the module' : [...new Set(used)].sort().join(', ');
  return `${file} uses ${what} from ${target} (pure)`;
}

export function containment(root: string, config: CruxConfig): Containment {
  const lang = languageOf(config);
  const files = sourceFiles(root, lang);
  const lines: Record<string, number> = {};
  const outside: string[] = [];
  for (const file of files) {
    const zone = classify(config, file);
    const count = fs.readFileSync(path.join(root, file), 'utf8').split('\n').filter((line) => line.trim() !== '').length;
    lines[zone] = (lines[zone] ?? 0) + count;
    if (OUTSIDE.includes(zone)) outside.push(file);
  }

  const pattern = LAW_FILE[lang];
  const laws = files.filter((file) => {
    if (classify(config, file) !== 'spec') return false;
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    return pattern.law.test(text) && !pattern.app.test(text);
  });

  const bypass: string[] = [];
  const lawImports: string[] = [];
  if (lang === 'rust') {
    const found = instrumentRust(root, config, files);
    bypass.push(...found.bypass.map((entry) => entry.replace(' uses ', ' imports ')));
    const items = new Map<string, string[]>();
    for (const use of found.pureUses) {
      if (!laws.includes(use.file)) continue;
      const key = `${use.file}\u0000${use.target}`;
      items.set(key, [...(items.get(key) ?? []), use.item]);
    }
    for (const [key, names] of items) {
      const [file, target] = key.split('\u0000') as [string, string];
      const message = lawMessage(file, target, names, lang);
      if (message) lawImports.push(message);
    }
  } else {
    const python = lang === 'python' ? pythonImports(root, config, [...outside, ...laws]) : {};
    const reachesOf = (file: string): Reach[] => (lang === 'python' ? python[file] ?? [] : typescriptImports(root, file));
    for (const file of outside) {
      for (const { target } of reachesOf(file)) {
        const zone = classify(config, target);
        if (PROTECTED.includes(zone)) bypass.push(`${file} imports ${target} (${zone})`);
      }
    }
    for (const file of laws) {
      for (const { target, names } of reachesOf(file)) {
        if (classify(config, target) !== 'pure') continue;
        const message = lawMessage(file, target, names, lang);
        if (message) lawImports.push(message);
      }
    }
  }
  return { bypass: [...new Set(bypass)].sort(), lawImports: [...new Set(lawImports)].sort(), lines };
}
