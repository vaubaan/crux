/**
 * ARCH-009 (Human Surface Laws Readability Gate) and ARCH-011 (Thin Composition Root Gate).
 */
import ts from 'typescript';

export type DiagEmitter = (
  node: ts.Node,
  rule: string,
  message: string,
  severity?: 'error' | 'warning',
) => void;

export const LAW_MAX_LINES = 20;
export const LAW_MAX_NESTING = 2;
export const APP_MAX_LINES = 120;

const MAGIC_REGEX_MSG =
  'ARCH-009: Magic regex forbidden in src/laws/. ' +
  'Use declared FIELD_CLASSIFICATIONS allowlists and known sensitive value checks instead.';

type LawFunctionNode =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration;

function isLawFunctionNode(node: ts.Node): node is LawFunctionNode {
  return (
    (ts.isFunctionDeclaration(node) && Boolean(node.body)) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    (ts.isMethodDeclaration(node) && Boolean(node.body))
  );
}

function getLawFunctionLabel(node: LawFunctionNode): string {
  if ('name' in node && node.name && ts.isIdentifier(node.name)) {
    return `Function "${node.name.text}"`;
  }
  if (
    node.parent &&
    ts.isVariableDeclaration(node.parent) &&
    ts.isIdentifier(node.parent.name)
  ) {
    return `Function "${node.parent.name.text}"`;
  }
  if (
    node.parent &&
    ts.isPropertyAssignment(node.parent) &&
    ts.isIdentifier(node.parent.name)
  ) {
    return `Callback "${node.parent.name.text}"`;
  }
  return 'Function/callback';
}

/** Counts non-empty, non-comment code lines occupied by an AST subtree. */
export function countNonEmptyCodeLines(sf: ts.SourceFile, node: ts.Node): number {
  const nodeStart = node.getStart(sf);
  const lines = new Set<number>();

  const collect = (current: ts.Node) => {
    if (ts.isJSDoc(current)) return;
    const children = current.getChildren(sf);
    if (children.length === 0) {
      const start = current.getStart(sf);
      const end = current.getEnd();
      if (start >= nodeStart && end > start) {
        const startLine = sf.getLineAndCharacterOfPosition(start).line;
        const parts = sf.text.slice(start, end).split(/\r?\n/);
        for (let i = 0; i < parts.length; i++) {
          if (parts[i]!.trim().length > 0) lines.add(startLine + i);
        }
      }
      return;
    }
    for (const child of children) collect(child);
  };

  collect(node);
  return lines.size;
}

function isControlFlowNode(node: ts.Node): boolean {
  return (
    ts.isIfStatement(node) ||
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node) ||
    ts.isSwitchStatement(node)
  );
}

function isElseIf(node: ts.Node): boolean {
  return (
    ts.isIfStatement(node) &&
    Boolean(node.parent) &&
    ts.isIfStatement(node.parent) &&
    node.parent.elseStatement === node
  );
}

function isRegExpConstructorCall(node: ts.Node): boolean {
  if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return false;
  return (
    (ts.isIdentifier(node.expression) && node.expression.text === 'RegExp') ||
    (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'RegExp')
  );
}

/**
 * Checks a single AST node inside `src/laws/` against ARCH-009 readability constraints
 * and returns the updated control-flow nesting depth for child traversal.
 */
export function checkLawReadabilityNode(
  node: ts.Node,
  sf: ts.SourceFile,
  relPath: string,
  cfDepth: number,
  addDiag: DiagEmitter,
): number {
  let nextDepth = cfDepth;

  if (isLawFunctionNode(node)) {
    const lineCount = countNonEmptyCodeLines(sf, node);
    if (lineCount > LAW_MAX_LINES) {
      addDiag(
        node,
        'ARCH-009',
        `ARCH-009: ${getLawFunctionLabel(node)} in src/laws/ has ${lineCount} ` +
          `non-empty lines (max ${LAW_MAX_LINES}). ` +
          'Decompose into small, plain-English law helpers.',
      );
    }
    nextDepth = 0;
  }

  if (isControlFlowNode(node)) {
    const elseIf = isElseIf(node);
    const effectiveDepth = elseIf ? cfDepth : cfDepth + 1;
    if (!elseIf && effectiveDepth > LAW_MAX_NESTING) {
      addDiag(
        node,
        'ARCH-009',
        `ARCH-009: Control-flow nesting depth ${effectiveDepth} exceeds max ` +
          `${LAW_MAX_NESTING} in "${relPath}" (src/laws/). Extract a named helper predicate.`,
      );
    }
    nextDepth = effectiveDepth;
  }

  if (ts.isRegularExpressionLiteral(node) || isRegExpConstructorCall(node)) {
    addDiag(node, 'ARCH-009', MAGIC_REGEX_MSG);
  }

  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'JSON' &&
    node.name.text === 'stringify'
  ) {
    addDiag(
      node,
      'ARCH-009',
      'ARCH-009: JSON.stringify() is forbidden in src/laws/. ' +
        'Use explicit structural helpers and field assertions instead of stringifying objects.',
    );
  }

  return nextDepth;
}

/** Checks a single AST node inside `src/app.ts` against ARCH-011 thin Composition Root rules. */
export function checkThinCompositionRootNode(
  node: ts.Node,
  relPath: string,
  addDiag: DiagEmitter,
): void {
  if (
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  ) {
    addDiag(
      node,
      'ARCH-011',
      `ARCH-011: Imperative loop is forbidden in Composition Root "${relPath}". ` +
        'Keep src/app.ts purely declarative wiring; move logic to src/syncs/, src/domain/, or src/harness.ts.',
    );
  }

  if (ts.isRegularExpressionLiteral(node)) {
    addDiag(
      node,
      'ARCH-011',
      `ARCH-011: Inline magic regex is forbidden in Composition Root "${relPath}". ` +
        'Move pattern/validation logic into src/domain/.',
    );
  } else if (isRegExpConstructorCall(node)) {
    addDiag(
      node,
      'ARCH-011',
      `ARCH-011: Inline magic regex (RegExp) is forbidden in Composition Root "${relPath}". ` +
        'Move pattern/validation logic into src/domain/.',
    );
  }

  if (
    ts.isCallExpression(node) &&
    ((ts.isIdentifier(node.expression) && node.expression.text === 'fetch') ||
      (ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'globalThis' &&
        node.expression.name.text === 'fetch'))
  ) {
    addDiag(
      node,
      'ARCH-011',
      `ARCH-011: Direct fetch() call is forbidden in Composition Root "${relPath}". ` +
        'Route external I/O through clouds/*/adapter.ts.',
    );
  }
}
