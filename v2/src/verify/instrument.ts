/**
 * Source instrumentation, done once per file while it is loaded into the sandbox.
 *
 *   coverage  every statement records that it ran (and becomes "the current site")
 *   mutants   every mutation is compiled in, switched on by `__cx.m === id`
 *             (mutant schemata: one load, hundreds of mutants, no rebuild)
 *   budgets   every loop iteration ticks a counter so a mutant cannot hang the run
 *
 * The emitted code talks to a global `__cx` object installed by the runner.
 */
import ts from 'typescript';

export interface StatementSite {
  readonly id: number;
  readonly file: string;
  readonly line: number;
  readonly endLine: number;
}

export interface MutantSite {
  readonly id: number;
  readonly file: string;
  readonly line: number;
  readonly col: number;
  /** Operator family, e.g. "boundary", "guard-removed". */
  readonly op: string;
  /** The original source text (shortened). */
  readonly before: string;
  /** What the mutation does, in words. */
  readonly change: string;
  /** Innermost statement containing the mutant; it is reached only if that statement ran. */
  readonly statement: number;
}

export interface Registry {
  statements: StatementSite[];
  mutants: MutantSite[];
}

export interface InstrumentOptions {
  readonly file: string;
  readonly cover: boolean;
  readonly mutate: boolean;
}

const BINARY_CODES: Record<string, number> = {
  '<': 1, '<=': 2, '>': 3, '>=': 4, '===': 5, '!==': 6, '==': 7, '!=': 8, '+': 9, '-': 10, '*': 11, '/': 12, '%': 13,
};

/** original operator -> mutated operators with the family they belong to */
const BINARY_MUTATIONS: Record<string, Array<[string, string]>> = {
  '<': [['<=', 'boundary'], ['>=', 'negated']],
  '<=': [['<', 'boundary'], ['>', 'negated']],
  '>': [['>=', 'boundary'], ['<=', 'negated']],
  '>=': [['>', 'boundary'], ['<', 'negated']],
  '===': [['!==', 'negated']],
  '!==': [['===', 'negated']],
  '==': [['!=', 'negated']],
  '!=': [['==', 'negated']],
  '+': [['-', 'arithmetic']],
  '-': [['+', 'arithmetic']],
  '*': [['/', 'arithmetic']],
  '/': [['*', 'arithmetic']],
};

const SKIPPED_STATEMENTS = new Set([
  ts.SyntaxKind.ImportDeclaration,
  ts.SyntaxKind.ImportEqualsDeclaration,
  ts.SyntaxKind.ExportDeclaration,
  ts.SyntaxKind.InterfaceDeclaration,
  ts.SyntaxKind.TypeAliasDeclaration,
  ts.SyntaxKind.EmptyStatement,
  ts.SyntaxKind.ModuleDeclaration,
]);

function containsAwaitOrYield(node: ts.Node): boolean {
  let found = false;
  const visit = (child: ts.Node): void => {
    if (found || ts.isFunctionLike(child)) return;
    if (ts.isAwaitExpression(child) || ts.isYieldExpression(child)) found = true;
    else ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** Instruments one TypeScript or JavaScript source file and returns runnable ES module code. */
export function instrument(source: string, opts: InstrumentOptions, registry: Registry): string {
  const scriptKind = /\.[cm]?tsx?$/.test(opts.file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const original = ts.createSourceFile(opts.file, source, ts.ScriptTarget.ES2022, true, scriptKind);

  const factory: ts.TransformerFactory<ts.SourceFile> = (context) => {
    const f = context.factory;
    const cx = (name: string): ts.Expression => f.createPropertyAccessExpression(f.createIdentifier('__cx'), name);
    const num = (value: number): ts.Expression => f.createNumericLiteral(value);
    let functionDepth = 0;
    const statementStack: number[] = [];

    const position = (node: ts.Node): { line: number; col: number } => {
      const lc = original.getLineAndCharacterOfPosition(node.getStart(original));
      return { line: lc.line + 1, col: lc.character + 1 };
    };
    const text = (node: ts.Node): string => {
      const raw = node.getText(original).replace(/\s+/g, ' ');
      return raw.length > 90 ? `${raw.slice(0, 87)}...` : raw;
    };
    const addMutant = (node: ts.Node, op: string, change: string): number => {
      const id = registry.mutants.length;
      registry.mutants.push({
        id,
        file: opts.file,
        ...position(node),
        op,
        before: text(node),
        change,
        statement: statementStack[statementStack.length - 1] ?? -1,
      });
      return id;
    };
    const canMutate = (): boolean => opts.mutate && functionDepth > 0;

    const addStatement = (node: ts.Node): number => {
      const id = registry.statements.length;
      const end = original.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
      registry.statements.push({ id, file: opts.file, line: position(node).line, endLine: end });
      return id;
    };
    /** `__cx.c[__cx.at = id] = 1` */
    const hit = (id: number): ts.Expression =>
      f.createAssignment(
        f.createElementAccessExpression(cx('c'), f.createAssignment(cx('at'), num(id))),
        num(1),
      );

    const isAssignment = (node: ts.Node): node is ts.BinaryExpression =>
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
    const isPropertyName = (node: ts.Node): boolean => {
      const parent = node.parent as ts.Node & { name?: ts.Node };
      return Boolean(parent) && parent.name === node;
    };

    const visitExpression = (node: ts.Node): ts.Node => {
      if (isAssignment(node)) {
        // Never rewrite an assignment target: only the assigned value can carry mutants.
        return f.updateBinaryExpression(node, node.left, node.operatorToken, ts.visitNode(node.right, visit) as ts.Expression);
      }
      if (ts.isBinaryExpression(node) && canMutate()) {
        const op = node.operatorToken.getText(original);
        const mutations = BINARY_MUTATIONS[op];
        const stringy = (side: ts.Expression): boolean =>
          ts.isStringLiteralLike(side) || ts.isTemplateExpression(side);
        if (mutations && !(op === '+' && (stringy(node.left) || stringy(node.right)))) {
          const ids = mutations.map(([to, family]) => addMutant(node, family, `\`${op}\` becomes \`${to}\``));
          const left = ts.visitNode(node.left, visit) as ts.Expression;
          const right = ts.visitNode(node.right, visit) as ts.Expression;
          const args = [left, right, num(BINARY_CODES[op]!), num(ids[0]!), num(BINARY_CODES[mutations[0]![0]]!)];
          if (mutations[1]) args.push(num(BINARY_CODES[mutations[1][0]]!));
          return f.createCallExpression(cx('b'), undefined, args);
        }
        if ((op === '&&' || op === '||') && !containsAwaitOrYield(node.right)) {
          const id = addMutant(node, 'logic', `\`${op}\` becomes \`${op === '&&' ? '||' : '&&'}\``);
          const left = ts.visitNode(node.left, visit) as ts.Expression;
          const right = ts.visitNode(node.right, visit) as ts.Expression;
          const thunk = f.createArrowFunction(undefined, undefined, [], undefined, undefined, right);
          return f.createCallExpression(cx('l'), undefined, [left, thunk, num(op === '&&' ? 1 : 0), num(id)]);
        }
      }
      if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken && canMutate()) {
        const id = addMutant(node, 'negation-removed', '`!` is dropped');
        const operand = ts.visitNode(node.operand, visit) as ts.Expression;
        return f.createCallExpression(cx('n'), undefined, [operand, num(id)]);
      }
      if ((node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) && canMutate()) {
        const isTrue = node.kind === ts.SyntaxKind.TrueKeyword;
        const id = addMutant(node, 'boolean-flipped', `\`${isTrue}\` becomes \`${!isTrue}\``);
        return f.createCallExpression(cx('f'), undefined, [isTrue ? f.createTrue() : f.createFalse(), num(id)]);
      }
      if (ts.isNumericLiteral(node) && canMutate() && !isPropertyName(node)) {
        const value = Number(node.text);
        if (Number.isSafeInteger(value)) {
          const next = value === 0 ? 1 : value + 1;
          const id = addMutant(node, 'constant', `\`${value}\` becomes \`${next}\``);
          return f.createCallExpression(cx('u'), undefined, [num(value), num(id)]);
        }
      }
      if (ts.isArrayLiteralExpression(node) && node.elements.length > 0 && canMutate()) {
        const id = addMutant(node, 'list-emptied', 'the list becomes empty');
        const kept = ts.visitEachChild(node, visit, context);
        return f.createConditionalExpression(
          f.createStrictEquality(cx('m'), num(id)),
          undefined,
          f.createArrayLiteralExpression([]),
          undefined,
          kept,
        );
      }
      if (ts.isConditionalExpression(node) && canMutate()) {
        const id = addMutant(node.condition, 'guard', 'condition is forced to true');
        addMutant(node.condition, 'guard', 'condition is forced to false');
        const condition = ts.visitNode(node.condition, visit) as ts.Expression;
        return f.updateConditionalExpression(
          node,
          f.createCallExpression(cx('q'), undefined, [condition, num(id)]),
          node.questionToken,
          ts.visitNode(node.whenTrue, visit) as ts.Expression,
          node.colonToken,
          ts.visitNode(node.whenFalse, visit) as ts.Expression,
        );
      }
      return ts.visitEachChild(node, visit, context);
    };

    const asBlock = (statement: ts.Statement): ts.Block =>
      ts.isBlock(statement) ? statement : f.createBlock([statement], true);

    const visitStatementCore = (node: ts.Statement): ts.Statement => {
      if (ts.isFunctionDeclaration(node)) {
        functionDepth++;
        const visited = ts.visitEachChild(node, visit, context);
        functionDepth--;
        return visited;
      }
      if (ts.isIfStatement(node) && canMutate()) {
        const id = addMutant(node.expression, 'guard', 'condition is forced to true');
        addMutant(node.expression, 'guard', 'condition is forced to false');
        const condition = ts.visitNode(node.expression, visit) as ts.Expression;
        return f.updateIfStatement(
          node,
          f.createCallExpression(cx('q'), undefined, [condition, num(id)]),
          ts.visitNode(node.thenStatement, visit) as ts.Statement,
          node.elseStatement ? (ts.visitNode(node.elseStatement, visit) as ts.Statement) : undefined,
        );
      }
      if (ts.isExpressionStatement(node) && canMutate()) {
        const expr = node.expression;
        const isCall = ts.isCallExpression(expr) && expr.expression.kind !== ts.SyntaxKind.SuperKeyword;
        if (isCall || isAssignment(expr) || ts.isDeleteExpression(expr)) {
          const id = addMutant(node, 'statement-removed', 'the statement is removed');
          const kept = ts.visitEachChild(node, visit, context);
          return f.createIfStatement(f.createStrictInequality(cx('m'), num(id)), f.createBlock([kept], false));
        }
      }
      if (ts.isIterationStatement(node, false)) {
        const visited = ts.visitEachChild(node, visit, context) as ts.IterationStatement;
        const tick = f.createExpressionStatement(f.createCallExpression(cx('k'), undefined, []));
        const body = f.createBlock([tick, ...asBlock(visited.statement).statements], true);
        if (ts.isForStatement(visited)) return f.updateForStatement(visited, visited.initializer, visited.condition, visited.incrementor, body);
        if (ts.isForOfStatement(visited)) return f.updateForOfStatement(visited, visited.awaitModifier, visited.initializer, visited.expression, body);
        if (ts.isForInStatement(visited)) return f.updateForInStatement(visited, visited.initializer, visited.expression, body);
        if (ts.isWhileStatement(visited)) return f.updateWhileStatement(visited, visited.expression, body);
        if (ts.isDoStatement(visited)) return f.updateDoStatement(visited, body, visited.expression);
      }
      return ts.visitEachChild(node, visit, context);
    };

    /** Visits a statement list, prefixing each statement with its coverage marker. */
    const visitStatements = (statements: ts.NodeArray<ts.Statement>): ts.Statement[] => {
      const out: ts.Statement[] = [];
      for (const statement of statements) {
        const skip =
          SKIPPED_STATEMENTS.has(statement.kind) ||
          (ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression)) ||
          (ts.canHaveModifiers(statement) &&
            ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword));
        if (skip || !opts.cover) {
          out.push(ts.visitNode(statement, visit) as ts.Statement);
          continue;
        }
        const id = addStatement(statement);
        statementStack.push(id);
        const visited = visitStatementCore(statement);
        statementStack.pop();
        out.push(f.createExpressionStatement(hit(id)), visited);
      }
      return out;
    };

    const visit = (node: ts.Node): ts.Node => {
      if (ts.isTypeNode(node)) return node;
      if (ts.isSourceFile(node)) {
        return f.updateSourceFile(node, visitStatements(node.statements));
      }
      if (ts.isFunctionLike(node) && !ts.isTypeNode(node)) {
        functionDepth++;
        let result: ts.Node;
        if (ts.isArrowFunction(node) && !ts.isBlock(node.body) && opts.cover) {
          const id = addStatement(node.body);
          statementStack.push(id);
          const body = ts.visitNode(node.body, visit) as ts.Expression;
          statementStack.pop();
          result = f.updateArrowFunction(
            node,
            node.modifiers,
            node.typeParameters,
            node.parameters,
            node.type,
            node.equalsGreaterThanToken,
            f.createParenthesizedExpression(f.createComma(hit(id), body)),
          );
        } else {
          result = ts.visitEachChild(node, visit, context);
        }
        functionDepth--;
        return result;
      }
      if (ts.isBlock(node)) return f.updateBlock(node, visitStatements(node.statements));
      if (ts.isCaseClause(node)) {
        return f.updateCaseClause(node, ts.visitNode(node.expression, visit) as ts.Expression, visitStatements(node.statements));
      }
      if (ts.isDefaultClause(node)) return f.updateDefaultClause(node, visitStatements(node.statements));
      if (ts.isStatement(node)) return visitStatementCore(node);
      return visitExpression(node);
    };

    return (file) => ts.visitNode(file, visit) as ts.SourceFile;
  };

  const result = ts.transpileModule(source, {
    fileName: opts.file,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      isolatedModules: true,
      verbatimModuleSyntax: false,
      sourceMap: false,
    },
    transformers: opts.cover || opts.mutate ? { before: [factory] } : undefined,
  });
  return result.outputText;
}

/** The runtime half of the instrumentation: operators, switches, and loop budget. */
export interface Cx {
  /** statement hit flags */ c: number[];
  /** current statement id */ at: number;
  /** active mutant id, or -1 */ m: number;
  /** loop iterations left */ left: number;
  k: () => void;
  b: (a: never, b: never, op: number, id: number, m1: number, m2?: number) => unknown;
  l: (a: unknown, b: () => unknown, isAnd: number, id: number) => unknown;
  n: (a: unknown, id: number) => boolean;
  f: (a: boolean, id: number) => boolean;
  u: (a: number, id: number) => number;
  q: (a: unknown, id: number) => unknown;
}

export const LOOP_BUDGET = 200_000;

export function createCx(): Cx {
  const binary = (a: never, b: never, op: number): unknown => {
    switch (op) {
      case 1: return a < b;
      case 2: return a <= b;
      case 3: return a > b;
      case 4: return a >= b;
      case 5: return a === b;
      case 6: return a !== b;
      // eslint-disable-next-line eqeqeq
      case 7: return a == b;
      // eslint-disable-next-line eqeqeq
      case 8: return a != b;
      case 9: return (a as number) + (b as number);
      case 10: return (a as number) - (b as number);
      case 11: return (a as number) * (b as number);
      case 12: return (a as number) / (b as number);
      default: return (a as number) % (b as number);
    }
  };
  const cx: Cx = {
    c: [],
    at: -1,
    m: -1,
    left: LOOP_BUDGET,
    k: () => {
      if (--cx.left < 0) throw new Error('crux: loop budget exhausted');
    },
    b: (a, b, op, id, m1, m2) => {
      const active = cx.m;
      if (active === id) return binary(a, b, m1);
      if (m2 !== undefined && active === id + 1) return binary(a, b, m2);
      return binary(a, b, op);
    },
    l: (a, b, isAnd, id) => {
      const and = cx.m === id ? !isAnd : Boolean(isAnd);
      return and ? a && b() : a || b();
    },
    n: (a, id) => (cx.m === id ? Boolean(a) : !a),
    f: (a, id) => (cx.m === id ? !a : a),
    u: (a, id) => (cx.m === id ? (a === 0 ? 1 : a + 1) : a),
    q: (a, id) => (cx.m === id ? true : cx.m === id + 1 ? false : a),
  };
  return cx;
}
