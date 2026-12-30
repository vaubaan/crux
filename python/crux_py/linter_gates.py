"""Path/zone utilities and ARCH-009 / ARCH-011 AST gates for the Crux Python linter."""

from __future__ import annotations

import ast
import fnmatch
import os
import re
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

FORBIDDEN_SDK_MODULES: frozenset[str] = frozenset(
    {
        "requests",
        "httpx",
        "urllib",
        "urllib3",
        "aiohttp",
        "http",
        "stripe",
        "supabase",
        "posthog",
        "boto3",
        "psycopg",
        "psycopg2",
        "sqlalchemy",
        "pymongo",
        "redis",
        "asyncpg",
        "sqlite3",
        "socket",
        "subprocess",
    }
)

LAW_MAX_LINES = 20
LAW_MAX_NESTING = 2
APP_MAX_LINES = 120

MAGIC_REGEX_MSG = (
    "ARCH-009: Magic regex forbidden in src/laws/. "
    "Use declared FIELD_CLASSIFICATIONS allowlists and known sensitive value checks instead."
)

FORBIDDEN_LAW_RE_CALLS: frozenset[str] = frozenset(
    {
        "re.compile",
        "re.search",
        "re.match",
        "re.fullmatch",
        "re.findall",
        "re.finditer",
        "re.sub",
        "re.subn",
        "re.split",
    }
)

CONTROL_FLOW_NODES: tuple[type[ast.AST], ...] = (
    (ast.If, ast.For, ast.AsyncFor, ast.While, ast.Match)
    if hasattr(ast, "Match")
    else (ast.If, ast.For, ast.AsyncFor, ast.While)
)

_IGNORED_DIRS: frozenset[str] = frozenset(
    {"__pycache__", ".venv", "venv", "node_modules", "dist", "target"}
)

DiagAdder = Callable[[ast.AST, str, str], None]


@dataclass
class LintDiagnostic:
    """Single architectural lint diagnostic emitted by Gate 1a."""

    file: str
    line: int
    col: int
    rule: str
    severity: str
    message: str


def normalize_src_dir(src_dir: str | None) -> str:
    """Normalize a `--src-dir` path to POSIX form without leading `./` or trailing `/`."""
    if not src_dir:
        return "src"
    cleaned = src_dir.replace("\\", "/").lstrip("./").rstrip("/")
    return cleaned if cleaned else "."


def glob_to_regex(pattern: str) -> re.Pattern[str]:
    """Compile a path glob supporting `**`, `*`, and `?` into a regex."""
    out = ["^"]
    idx = 0
    length = len(pattern)
    while idx < length:
        ch = pattern[idx]
        if ch == "*":
            if idx + 1 < length and pattern[idx + 1] == "*":
                if idx + 2 < length and pattern[idx + 2] == "/":
                    out.append("(?:.*/)?")
                    idx += 3
                else:
                    out.append(".*")
                    idx += 2
            else:
                out.append("[^/]*")
                idx += 1
        elif ch == "?":
            out.append("[^/]")
            idx += 1
        else:
            out.append(re.escape(ch))
            idx += 1
    out.append("$")
    return re.compile("".join(out))


def is_excluded(
    rel_path: str,
    zone_rel: str,
    excludes: list[str] | tuple[str, ...] | None,
) -> bool:
    """Return True if `rel_path` or `zone_rel` matches any user `--exclude` pattern."""
    if not excludes:
        return False
    base = Path(rel_path).name
    for raw in excludes:
        pat = raw.replace("\\", "/").strip()
        if pat.startswith("./"):
            pat = pat[2:]
        if not pat:
            continue
        if "*" in pat or "?" in pat:
            rx = glob_to_regex(pat)
            if (
                rx.match(rel_path)
                or rx.match(zone_rel)
                or ("/" not in pat and fnmatch.fnmatch(base, pat))
            ):
                return True
        elif pat in rel_path or pat in zone_rel:
            return True
    return False


def classify_zone(zone_rel: str) -> str:
    """Classify a source-relative POSIX path into its Crux architectural zone."""
    norm = zone_rel.replace("\\", "/")
    for zone in ("platform", "clouds", "syncs", "domain", "laws", "surface", "workers"):
        if norm.startswith(f"{zone}/"):
            return zone
    return "other"


def is_allowed_service_role_path(zone_rel: str) -> bool:
    """Return True only for privileged paths permitted to reference SERVICE_ROLE."""
    return (
        zone_rel == "platform/secrets.py"
        or bool(re.match(r"^workers/reconciler([._/-].*)?\.py$", zone_rel))
        or bool(re.match(r"^workers/system[-_][^/]+\.py$", zone_rel))
    )


def is_test_file(zone_rel: str) -> bool:
    """Return True if the filename follows Python unit-test naming conventions."""
    base = Path(zone_rel).name
    return base.startswith("test_") or base.endswith("_test.py")


def is_allowed_root_entry_file(zone_rel: str) -> bool:
    """Return True for canonical root entry files permitted directly under `--src-dir`."""
    return zone_rel in {"app.py", "harness.py", "__init__.py", "__main__.py"} or is_test_file(
        zone_rel
    )


def is_allowed_io_path(zone_rel: str, zone: str, is_test: bool) -> bool:
    """Return True only for paths allowed to import external SDKs or invoke filesystem/network I/O."""
    if zone == "platform" or is_test:
        return True
    return bool(re.match(r"^clouds/[^/]+/adapter(?:/|\.py$)", zone_rel))


def walk_py_files(src_dir: Path) -> list[Path]:
    """Deterministically walk all `.py` files under `src_dir`, skipping build artifacts."""
    out: list[Path] = []
    if not src_dir.exists():
        return out
    for root, dirs, files in os.walk(src_dir):
        dirs[:] = sorted(
            d for d in dirs if d not in _IGNORED_DIRS and not d.startswith(".")
        )
        for fname in sorted(files):
            if fname.endswith(".py"):
                out.append(Path(root) / fname)
    return out


def dotted_name(node: ast.AST) -> str:
    """Extract a dotted identifier chain (`a.b.c`) from an AST Name/Attribute node."""
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        parent = dotted_name(node.value)
        return f"{parent}.{node.attr}" if parent else node.attr
    return ""


def is_re_import(node: ast.Import | ast.ImportFrom) -> bool:
    """Return True if an import statement pulls in Python's `re` regex module."""
    if isinstance(node, ast.Import):
        return any(
            alias.name == "re" or alias.name.startswith("re.")
            for alias in node.names
        )
    mod = node.module or ""
    return mod == "re" or mod.startswith("re.")


def extract_imported_modules(node: ast.Import | ast.ImportFrom) -> list[str]:
    """Return all module paths referenced by an `import` or `from ... import` node."""
    if isinstance(node, ast.Import):
        return [alias.name for alias in node.names]
    mod = node.module or ""
    return [mod] + [f"{mod}.{alias.name}" if mod else alias.name for alias in node.names]


def surface_import_targets(node: ast.Import | ast.ImportFrom) -> list[str]:
    """Compute candidate imported module paths checked by ARCH-010 inside `src/surface/`."""
    if isinstance(node, ast.Import):
        return [alias.name for alias in node.names]
    if node.module:
        parts = node.module.split(".")
        if "syncs" in parts or ("clouds" in parts and "adapter" in parts):
            return [node.module]
    return [
        f"{node.module}.{alias.name}" if node.module else alias.name
        for alias in node.names
    ]


def is_docstring_stmt(stmt: ast.stmt) -> bool:
    """Return True if `stmt` is a standalone string-literal docstring expression."""
    return (
        isinstance(stmt, ast.Expr)
        and isinstance(stmt.value, ast.Constant)
        and isinstance(stmt.value.value, str)
    )


def count_non_empty_module_lines(tree: ast.Module, source_lines: list[str]) -> int:
    """Count non-empty, non-comment code lines in a module, excluding its module docstring."""
    doc_range: tuple[int, int] | None = None
    if tree.body and is_docstring_stmt(tree.body[0]):
        first = tree.body[0]
        end_line = getattr(first, "end_lineno", first.lineno) or first.lineno
        doc_range = (first.lineno, end_line)

    count = 0
    for line_no, raw in enumerate(source_lines, start=1):
        if doc_range is not None and doc_range[0] <= line_no <= doc_range[1]:
            continue
        stripped = raw.strip()
        if stripped and not stripped.startswith("#"):
            count += 1
    return count


def count_non_empty_body_lines(
    fn_node: ast.FunctionDef | ast.AsyncFunctionDef,
    source_lines: list[str],
) -> int:
    """Count non-empty, non-comment lines in a function body, excluding its docstring."""
    if not fn_node.body:
        return 0
    stmts = (
        fn_node.body[1:]
        if len(fn_node.body) > 1 and is_docstring_stmt(fn_node.body[0])
        else fn_node.body
    )
    start_line = stmts[0].lineno
    end_line = max(getattr(s, "end_lineno", s.lineno) or s.lineno for s in stmts)
    count = 0
    for line_no in range(start_line, min(end_line, len(source_lines)) + 1):
        stripped = source_lines[line_no - 1].strip()
        if stripped and not stripped.startswith("#"):
            count += 1
    return count


def is_elif(parent: ast.If, child: ast.AST, source_lines: list[str]) -> bool:
    """Return True when `child` is an `elif` continuation of `parent` rather than nested `if`."""
    if not isinstance(child, ast.If):
        return False
    if len(parent.orelse) == 1 and parent.orelse[0] is child:
        if 1 <= child.lineno <= len(source_lines):
            if source_lines[child.lineno - 1][child.col_offset :].startswith("elif"):
                return True
    return False


def check_law_control_flow(
    stmts: list[ast.stmt],
    source_lines: list[str],
    rel_path: str,
    add_diag: DiagAdder,
) -> None:
    """Enforce `LAW_MAX_NESTING` inside a single `src/laws/` function body."""

    def walk_cf(node: ast.AST, depth: int, is_elif_branch: bool = False) -> None:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            return
        if isinstance(node, CONTROL_FLOW_NODES):
            next_depth = depth + 1
            if not is_elif_branch and next_depth > LAW_MAX_NESTING:
                add_diag(
                    node,
                    "ARCH-009",
                    f"ARCH-009: Control-flow nesting depth {next_depth} exceeds max "
                    f'{LAW_MAX_NESTING} in "{rel_path}" (src/laws/). '
                    "Extract a named helper predicate.",
                )
            if isinstance(node, ast.If):
                for child in node.body:
                    walk_cf(child, next_depth, False)
                if len(node.orelse) == 1 and is_elif(node, node.orelse[0], source_lines):
                    walk_cf(node.orelse[0], depth, True)
                else:
                    for child in node.orelse:
                        walk_cf(child, next_depth, False)
                return
            for child in ast.iter_child_nodes(node):
                walk_cf(child, next_depth, False)
            return
        for child in ast.iter_child_nodes(node):
            walk_cf(child, depth, False)

    for stmt in stmts:
        walk_cf(stmt, 0, False)


def check_laws_readability_gate(
    tree: ast.Module,
    source_lines: list[str],
    rel_path: str,
    add_diag: DiagAdder,
) -> None:
    """Enforce ARCH-009 inside `src/laws/`: max 20 lines, depth <= 2, zero regexes."""
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)) and is_re_import(node):
            add_diag(node, "ARCH-009", MAGIC_REGEX_MSG)
        elif isinstance(node, ast.Call):
            if dotted_name(node.func) in FORBIDDEN_LAW_RE_CALLS:
                add_diag(node, "ARCH-009", MAGIC_REGEX_MSG)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            body_lines = count_non_empty_body_lines(node, source_lines)
            if body_lines > LAW_MAX_LINES:
                add_diag(
                    node,
                    "ARCH-009",
                    f'ARCH-009: Function "{node.name}" in src/laws/ has {body_lines} '
                    f"non-empty body lines (max {LAW_MAX_LINES}). "
                    "Decompose into small, plain-English law helpers.",
                )
            check_law_control_flow(node.body, source_lines, rel_path, add_diag)


def check_app_composition_root_gate(
    tree: ast.Module,
    source_lines: list[str],
    rel_path: str,
    add_diag: DiagAdder,
    diagnostics: list[LintDiagnostic],
) -> None:
    """Enforce ARCH-011 on `src/app.py`: <= 120 code lines, zero loops, regex, or I/O."""
    app_lines = count_non_empty_module_lines(tree, source_lines)
    if app_lines > APP_MAX_LINES:
        diagnostics.append(
            LintDiagnostic(
                file=rel_path,
                line=1,
                col=1,
                rule="ARCH-011",
                severity="error",
                message=(
                    f'ARCH-011: Composition Root "{rel_path}" has {app_lines} non-empty '
                    f"code lines (max {APP_MAX_LINES}). Keep src/app.py a thin wiring "
                    "manifest; move syncs to src/syncs/ and simulation helpers to src/harness.py."
                ),
            )
        )

    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            if is_re_import(node):
                add_diag(
                    node,
                    "ARCH-011",
                    f'ARCH-011: Inline regex import ("re") is forbidden in Composition Root '
                    f'"{rel_path}". Move pattern/validation logic into src/domain/.',
                )
            seen_sdk: set[str] = set()
            for mod in extract_imported_modules(node):
                top = mod.split(".")[0]
                if top in FORBIDDEN_SDK_MODULES and top not in seen_sdk:
                    seen_sdk.add(top)
                    add_diag(
                        node,
                        "ARCH-011",
                        f'ARCH-011: Direct I/O or external SDK import "{top}" is forbidden in '
                        f'Composition Root "{rel_path}" (move to clouds/*/adapter.py).',
                    )
        elif isinstance(node, ast.Call):
            fn_name = dotted_name(node.func)
            if fn_name in FORBIDDEN_LAW_RE_CALLS or fn_name.startswith("re."):
                add_diag(
                    node,
                    "ARCH-011",
                    f"ARCH-011: Inline regex call {fn_name}() is forbidden in Composition "
                    f'Root "{rel_path}". Move pattern/validation logic into src/domain/.',
                )
            if fn_name == "open":
                add_diag(
                    node,
                    "ARCH-011",
                    f'ARCH-011: Direct filesystem open() is forbidden in Composition Root '
                    f'"{rel_path}". Move I/O into clouds/*/adapter.py.',
                )
        elif isinstance(node, (ast.For, ast.AsyncFor, ast.While)):
            add_diag(
                node,
                "ARCH-011",
                f'ARCH-011: Imperative loop is forbidden in Composition Root "{rel_path}". '
                "Keep src/app.py purely declarative wiring; move logic to src/syncs/, "
                "src/domain/, or src/harness.py.",
            )
