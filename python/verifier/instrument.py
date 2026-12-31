"""Source instrumentation for Python, done once per file while it is loaded.

    coverage  every statement records that it ran
    mutants   every mutation is compiled in, switched on by `__cx.m == id`
    budgets   every loop iteration ticks a counter so a mutant cannot hang a run

The tree is compiled directly, so line numbers stay those of the original file.
"""
import ast
import copy

_compile = compile

_COMPARE = {
    ast.Lt: ("<", [(ast.LtE, "<=", "boundary"), (ast.GtE, ">=", "negated")]),
    ast.LtE: ("<=", [(ast.Lt, "<", "boundary"), (ast.Gt, ">", "negated")]),
    ast.Gt: (">", [(ast.GtE, ">=", "boundary"), (ast.LtE, "<=", "negated")]),
    ast.GtE: (">=", [(ast.Gt, ">", "boundary"), (ast.Lt, "<", "negated")]),
    ast.Eq: ("==", [(ast.NotEq, "!=", "negated")]),
    ast.NotEq: ("!=", [(ast.Eq, "==", "negated")]),
    ast.Is: ("is", [(ast.IsNot, "is not", "negated")]),
    ast.IsNot: ("is not", [(ast.Is, "is", "negated")]),
    ast.In: ("in", [(ast.NotIn, "not in", "negated")]),
    ast.NotIn: ("not in", [(ast.In, "in", "negated")]),
}
_ARITHMETIC = {
    ast.Add: ("+", ast.Sub, "-"),
    ast.Sub: ("-", ast.Add, "+"),
    ast.Mult: ("*", ast.Div, "/"),
    ast.Div: ("/", ast.Mult, "*"),
    ast.FloorDiv: ("//", ast.Mult, "*"),
    ast.Mod: ("%", ast.Mult, "*"),
}


def _is_text(node):
    return isinstance(node, ast.JoinedStr) or (isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes)))


class _Instrumenter(ast.NodeTransformer):
    def __init__(self, source, file, cover, mutate, registry):
        self.source = source
        self.file = file
        self.cover = cover
        self.mutate = mutate
        self.registry = registry
        self.depth = 0
        self.statements = []

    # --- helpers -------------------------------------------------------------------------
    def _text(self, node):
        raw = " ".join((ast.get_source_segment(self.source, node) or "").split())
        return raw if len(raw) <= 90 else raw[:87] + "..."

    def _mutant(self, node, op, change):
        mutants = self.registry["mutants"]
        mutants.append({
            "id": len(mutants), "file": self.file, "line": node.lineno, "col": node.col_offset + 1,
            "op": op, "before": self._text(node), "change": change,
            "statement": self.statements[-1] if self.statements else -1,
        })
        return len(mutants) - 1

    def _can_mutate(self):
        return self.mutate and self.depth > 0

    @staticmethod
    def _cx(name):
        return ast.Attribute(value=ast.Name(id="__cx", ctx=ast.Load()), attr=name, ctx=ast.Load())

    def _call(self, name, *args):
        return ast.Call(func=self._cx(name), args=list(args), keywords=[])

    def _active(self, mutant):
        return ast.Compare(left=self._cx("m"), ops=[ast.Eq()], comparators=[ast.Constant(mutant)])

    def _fix(self, new, old):
        return ast.fix_missing_locations(ast.copy_location(new, old))

    # --- scopes --------------------------------------------------------------------------
    def _function(self, node):
        node.decorator_list = [self.visit(item) for item in node.decorator_list]
        self.depth += 1
        node.body = self._body(node.body, docstring=True)
        self.depth -= 1
        return node

    visit_FunctionDef = _function
    visit_AsyncFunctionDef = _function

    def visit_Lambda(self, node):
        self.depth += 1
        node.body = self.visit(node.body)
        self.depth -= 1
        return node

    def visit_ClassDef(self, node):
        node.body = [self.visit(item) for item in node.body]
        return node

    def visit_Module(self, node):
        node.body = [self.visit(item) for item in node.body]
        return node

    # --- statements ----------------------------------------------------------------------
    def _body(self, body, docstring=False, loop=False):
        out = []
        if loop and self.depth > 0 and (self.cover or self.mutate):
            out.append(self._fix(ast.Expr(self._call("k")), body[0]))
        for index, statement in enumerate(body):
            is_doc = docstring and index == 0 and isinstance(statement, ast.Expr) and _is_text(statement.value)
            if self.depth == 0 or is_doc or isinstance(statement, (ast.Global, ast.Nonlocal)):
                out.append(statement if is_doc else self.visit(statement))
                continue
            sid = -1
            if self.cover:
                statements = self.registry["statements"]
                sid = len(statements)
                statements.append({"id": sid, "file": self.file, "line": statement.lineno, "endLine": statement.end_lineno or statement.lineno})
                out.append(self._fix(ast.Expr(self._call("c", ast.Constant(sid))), statement))
            self.statements.append(sid)
            removable = isinstance(statement, (ast.Assign, ast.AugAssign, ast.Delete)) or (
                isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call)
            )
            mutant = self._mutant(statement, "statement-removed", "the statement is removed") if removable and self._can_mutate() else None
            visited = self.visit(statement)
            self.statements.pop()
            if mutant is not None:
                keep = ast.Compare(left=self._cx("m"), ops=[ast.NotEq()], comparators=[ast.Constant(mutant)])
                visited = self._fix(ast.If(test=keep, body=[visited], orelse=[]), statement)
            out.append(visited)
        return out

    def _guard(self, test):
        if not self._can_mutate():
            return self.visit(test)
        first = self._mutant(test, "guard", "condition is forced to true")
        self._mutant(test, "guard", "condition is forced to false")
        return self._fix(self._call("q", self.visit(test), ast.Constant(first)), test)

    def visit_If(self, node):
        node.test = self._guard(node.test)
        node.body = self._body(node.body)
        node.orelse = self._body(node.orelse) if node.orelse else []
        return node

    def visit_IfExp(self, node):
        node.test = self._guard(node.test)
        node.body = self.visit(node.body)
        node.orelse = self.visit(node.orelse)
        return node

    def visit_While(self, node):
        node.test = self.visit(node.test)
        node.body = self._body(node.body, loop=True)
        node.orelse = self._body(node.orelse) if node.orelse else []
        return node

    def _for(self, node):
        node.iter = self.visit(node.iter)
        node.body = self._body(node.body, loop=True)
        node.orelse = self._body(node.orelse) if node.orelse else []
        return node

    visit_For = _for
    visit_AsyncFor = _for

    def _with(self, node):
        node.items = [self.visit(item) for item in node.items]
        node.body = self._body(node.body)
        return node

    visit_With = _with
    visit_AsyncWith = _with

    def visit_Try(self, node):
        node.body = self._body(node.body)
        for handler in node.handlers:
            handler.body = self._body(handler.body)
        node.orelse = self._body(node.orelse) if node.orelse else []
        node.finalbody = self._body(node.finalbody) if node.finalbody else []
        return node

    def visit_Match(self, node):
        node.subject = self.visit(node.subject)
        for case in node.cases:
            case.body = self._body(case.body)
        return node

    # --- expressions ---------------------------------------------------------------------
    def visit_Compare(self, node):
        plan = _COMPARE.get(type(node.ops[0])) if len(node.ops) == 1 else None
        if not plan or not self._can_mutate():
            return self.generic_visit(node)
        symbol, variants = plan
        ids = [self._mutant(node, family, f"`{symbol}` becomes `{to}`") for _, to, family in variants]
        node = self.generic_visit(node)
        result = node
        for mutant, (op, _, _) in reversed(list(zip(ids, variants))):
            changed = ast.Compare(left=copy.deepcopy(node.left), ops=[op()], comparators=copy.deepcopy(node.comparators))
            result = ast.IfExp(test=self._active(mutant), body=changed, orelse=result)
        return self._fix(result, node)

    def visit_BoolOp(self, node):
        if not self._can_mutate():
            return self.generic_visit(node)
        is_and = isinstance(node.op, ast.And)
        mutant = self._mutant(node, "logic", f"`{'and' if is_and else 'or'}` becomes `{'or' if is_and else 'and'}`")
        node = self.generic_visit(node)
        swapped = ast.BoolOp(op=ast.Or() if is_and else ast.And(), values=copy.deepcopy(node.values))
        return self._fix(ast.IfExp(test=self._active(mutant), body=swapped, orelse=node), node)

    def visit_UnaryOp(self, node):
        if not isinstance(node.op, ast.Not) or not self._can_mutate():
            return self.generic_visit(node)
        mutant = self._mutant(node, "negation-removed", "`not` is dropped")
        return self._fix(self._call("n", self.visit(node.operand), ast.Constant(mutant)), node)

    def visit_BinOp(self, node):
        plan = _ARITHMETIC.get(type(node.op))
        if not plan or not self._can_mutate() or _is_text(node.left) or _is_text(node.right):
            return self.generic_visit(node)
        symbol, other, to = plan
        mutant = self._mutant(node, "arithmetic", f"`{symbol}` becomes `{to}`")
        node = self.generic_visit(node)
        changed = ast.BinOp(left=copy.deepcopy(node.left), op=other(), right=copy.deepcopy(node.right))
        return self._fix(ast.IfExp(test=self._active(mutant), body=changed, orelse=node), node)

    def visit_Constant(self, node):
        if not self._can_mutate():
            return node
        if isinstance(node.value, bool):
            mutant = self._mutant(node, "boolean-flipped", f"`{node.value}` becomes `{not node.value}`")
            return self._fix(self._call("f", node, ast.Constant(mutant)), node)
        if isinstance(node.value, (int, float)):
            nxt = 1 if node.value == 0 else node.value + 1
            mutant = self._mutant(node, "constant", f"`{node.value}` becomes `{nxt}`")
            return self._fix(self._call("u", node, ast.Constant(mutant)), node)
        return node

    def visit_List(self, node):
        if not self._can_mutate() or not node.elts or not isinstance(node.ctx, ast.Load):
            return self.generic_visit(node)
        mutant = self._mutant(node, "list-emptied", "the list becomes empty")
        node = self.generic_visit(node)
        return self._fix(ast.IfExp(test=self._active(mutant), body=ast.List(elts=[], ctx=ast.Load()), orelse=node), node)

    # Places where rewriting would change meaning or is not allowed.
    def visit_JoinedStr(self, node):
        return node

    def visit_Subscript(self, node):
        node.value = self.visit(node.value)
        if not isinstance(node.slice, ast.Constant):
            node.slice = self.visit(node.slice)
        return node

    def visit_arguments(self, node):
        return node

    def visit_AnnAssign(self, node):
        if node.value is not None:
            node.value = self.visit(node.value)
        return node

    def visit_MatchValue(self, node):
        return node


def instrument(source, file, cover, mutate, registry):
    """Returns a code object for `source`, adding its statements and mutants to `registry`."""
    tree = ast.parse(source, filename=file)
    if cover or mutate:
        tree = _Instrumenter(source, file, cover, mutate, registry).visit(tree)
        ast.fix_missing_locations(tree)
    return _compile(tree, file, "exec", dont_inherit=True)


class Cx:
    """The runtime half: hit flags, the active mutant, and the loop budget."""

    LOOP_BUDGET = 200_000

    def __init__(self):
        self.hit = set()
        self.m = -1
        self.left = self.LOOP_BUDGET

    def c(self, sid):
        self.hit.add(sid)

    def k(self):
        self.left -= 1
        if self.left < 0:
            raise RuntimeError("crux: loop budget exhausted")

    def q(self, value, mutant):
        if self.m == mutant:
            return True
        if self.m == mutant + 1:
            return False
        return value

    def n(self, value, mutant):
        return bool(value) if self.m == mutant else not value

    def f(self, value, mutant):
        return (not value) if self.m == mutant else value

    def u(self, value, mutant):
        if self.m != mutant:
            return value
        return 1 if value == 0 else value + 1
