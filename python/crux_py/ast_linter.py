"""Gate 1a — Crux Python AST Purity, Secrets, PII & Boundary Linter (stdlib `ast` only)."""

from __future__ import annotations

import ast
import json
import re
import sys
from dataclasses import asdict
from pathlib import Path

if __package__:
    from . import linter_gates as gates
else:  # Support direct script invocation (`python3 python/crux_py/ast_linter.py`)
    _PKG_DIR = str(Path(__file__).resolve().parent)
    if _PKG_DIR not in sys.path:
        sys.path.insert(0, _PKG_DIR)
    import linter_gates as gates  # type: ignore[import-not-found,no-redef]

LintDiagnostic = gates.LintDiagnostic

_SERVICE_ROLE_RE = re.compile(r"SERVICE_ROLE|service_role_key|serviceRoleKey", re.I)
_SERVICE_ROLE_SCOPE = (
    "(restricted to platform/secrets.py, workers/reconciler*, workers/system-*)."
)
_NONDETERMINISTIC_CALLS: frozenset[str] = frozenset(
    {
        "time.time",
        "time.monotonic",
        "datetime.now",
        "datetime.datetime.now",
        "datetime.utcnow",
        "uuid.uuid4",
    }
)


def _err(file: str, line: int, col: int, rule: str, msg: str) -> LintDiagnostic:
    return LintDiagnostic(file=file, line=line, col=col, rule=rule, severity="error", message=msg)


def _check_imports(
    node: ast.Import | ast.ImportFrom,
    zone: str,
    zone_rel: str,
    rel_path: str,
    is_app: bool,
    is_test: bool,
    add_diag: gates.DiagAdder,
) -> None:
    """Enforce ARCH-004 (SDKs), ARCH-005 (import DAG), and ARCH-010 (surface boundary)."""
    if zone == "surface":
        for target in gates.surface_import_targets(node):
            parts = [p for p in target.split(".") if p]
            if "syncs" in parts or ("clouds" in parts and "adapter" in parts):
                prefix = "." * node.level if isinstance(node, ast.ImportFrom) else ""
                add_diag(
                    node,
                    "ARCH-010",
                    "ARCH-010: src/surface/ cannot bypass the Composition Root by "
                    f'importing "{prefix}{target}" directly. Route commands through '
                    "app.dispatch(...) in src/app.py.",
                )
                break

    allow_io = gates.is_allowed_io_path(zone_rel, zone, is_test)
    seen_sdk: set[str] = set()
    for mod in gates.extract_imported_modules(node):
        top = mod.split(".")[0]
        parts_list = mod.split(".")
        if not is_app and not allow_io and top in gates.FORBIDDEN_SDK_MODULES and top not in seen_sdk:
            seen_sdk.add(top)
            scope_label = f'"{rel_path}"' if zone == "other" else f"{zone}/"
            add_diag(
                node,
                "ARCH-004",
                f'Impure I/O or external SDK import "{top}" is forbidden inside '
                f"{scope_label} (move to clouds/*/adapter.py).",
            )
        if zone in {"syncs", "domain"}:
            if "adapter" in mod or "fake" in mod:
                add_diag(
                    node,
                    "ARCH-005",
                    f'{zone}/ must depend only on contract.py, never on adapter/fake ("{mod}").',
                )
            if "platform.secrets" in mod or mod.endswith(".secrets") or mod == "secrets":
                add_diag(node, "ARCH-005", f'{zone}/ cannot import platform.secrets ("{mod}").')
            if "surface" in parts_list:
                add_diag(node, "ARCH-005", f'{zone}/ cannot depend on surface/ ("{mod}").')
        if zone == "domain" and "syncs" in parts_list:
            add_diag(node, "ARCH-005", f'domain/ must stay pure and cannot import syncs/ ("{mod}").')
        if zone_rel.startswith("surface/widgets/"):
            if (set(parts_list) & {"laws", "syncs", "adapter"}) or "platform.secrets" in mod:
                add_diag(
                    node,
                    "ARCH-005",
                    f'MCP Widget "{rel_path}" cannot import server/law/secret module "{mod}".',
                )


def _check_calls(
    node: ast.Call,
    zone: str,
    zone_rel: str,
    rel_path: str,
    is_app: bool,
    is_telemetry: bool,
    is_test: bool,
    add_diag: gates.DiagAdder,
) -> None:
    """Enforce ARCH-002 (logging), ARCH-003 (determinism), and ARCH-004 (`open`) on calls."""
    fn_name = gates.dotted_name(node.func)
    if not is_telemetry and not is_test:
        if fn_name == "print" or fn_name.startswith("logging."):
            add_diag(
                node,
                "ARCH-002",
                f'Imperative {fn_name}() is forbidden in "{rel_path}" (structured redacted '
                "logs must route through platform/telemetry.py to prevent PII/secret leaks).",
            )
    if zone in {"syncs", "domain"}:
        if fn_name in _NONDETERMINISTIC_CALLS or fn_name.startswith("random."):
            add_diag(
                node,
                "ARCH-003",
                f"Nondeterministic call {fn_name}() is forbidden inside {zone}/ "
                "(breaks DST determinism).",
            )
    if not is_app and not gates.is_allowed_io_path(zone_rel, zone, is_test) and fn_name == "open":
        scope_label = f'"{rel_path}"' if zone == "other" else f"{zone}/"
        add_diag(
            node,
            "ARCH-004",
            f"Direct filesystem open() is forbidden inside {scope_label} "
            "(move I/O to clouds/*/adapter.py).",
        )


def _check_service_role(
    node: ast.AST,
    zone: str,
    zone_rel: str,
    rel_path: str,
    src_dir_rel: str,
    add_diag: gates.DiagAdder,
) -> None:
    """Enforce ARCH-001 (`os.environ`/`os.getenv`) and ARCH-006 (`SERVICE_ROLE` isolation)."""
    allowed = gates.is_allowed_service_role_path(zone_rel)
    if isinstance(node, ast.Attribute):
        dotted = gates.dotted_name(node)
        if dotted in {"os.environ", "os.getenv"} and zone_rel != "platform/secrets.py":
            add_diag(
                node,
                "ARCH-001",
                f"Direct {dotted} access is forbidden outside "
                f"{src_dir_rel}/platform/secrets.py (use scoped credentials injection).",
            )
        if _SERVICE_ROLE_RE.search(node.attr) and not allowed:
            add_diag(
                node,
                "ARCH-006",
                f'Privileged Supabase SERVICE_ROLE attribute "{node.attr}" is forbidden '
                f'in "{rel_path}" {_SERVICE_ROLE_SCOPE}',
            )
    elif isinstance(node, ast.Name):
        if _SERVICE_ROLE_RE.search(node.id) and not allowed:
            add_diag(
                node,
                "ARCH-006",
                f'Privileged Supabase SERVICE_ROLE identifier "{node.id}" is forbidden '
                f'in "{rel_path}" {_SERVICE_ROLE_SCOPE}',
            )
    elif isinstance(node, ast.Constant) and isinstance(node.value, str):
        if _SERVICE_ROLE_RE.search(node.value) and not allowed and zone != "laws":
            add_diag(
                node,
                "ARCH-006",
                f'Privileged Supabase SERVICE_ROLE string is forbidden in "{rel_path}" '
                f"{_SERVICE_ROLE_SCOPE}",
            )


def _widget_kv_pairs(node: ast.AST) -> list[tuple[str | None, ast.AST]]:
    if isinstance(node, ast.Call):
        return [(kw.arg, kw.value) for kw in node.keywords]
    if isinstance(node, ast.Dict):
        return [
            (k.value, v)
            for k, v in zip(node.keys, node.values)
            if isinstance(k, ast.Constant) and isinstance(k.value, str)
        ]
    return []


def _check_file_contracts(
    tree: ast.Module,
    zone_rel: str,
    rel_path: str,
    diagnostics: list[LintDiagnostic],
) -> None:
    """Enforce ARCH-007 (cloud contract classifications) and ARCH-008 (MCP widget CSP)."""
    is_contract = zone_rel.startswith("clouds/") and zone_rel.endswith("/contract.py")
    is_widget = zone_rel.startswith("surface/widgets/") and zone_rel.endswith("_widget.py")
    if not is_contract and not is_widget:
        return

    has_fields = False
    has_domains = False
    has_fallback = False

    for node in ast.walk(tree):
        if is_contract:
            targets = (
                node.targets
                if isinstance(node, ast.Assign)
                else [node.target]
                if isinstance(node, ast.AnnAssign)
                else []
            )
            if any(isinstance(t, ast.Name) and t.id == "FIELD_CLASSIFICATIONS" for t in targets):
                has_fields = True
        if is_widget:
            for key, val in _widget_kv_pairs(node):
                if key == "allowed_domains" and isinstance(val, (ast.List, ast.Tuple)):
                    has_domains = True
                if key == "has_text_fallback" and isinstance(val, ast.Constant) and val.value is True:
                    has_fallback = True

    if is_contract and not has_fields:
        msg = (
            f'Cloud contract "{rel_path}" must define FIELD_CLASSIFICATIONS '
            "tagging fields as public | internal | pii | secret."
        )
        diagnostics.append(_err(rel_path, 1, 1, "ARCH-007", msg))
    if is_widget and not has_domains:
        msg = f'MCP Widget "{rel_path}" must declare allowed_domains CSP list/tuple.'
        diagnostics.append(_err(rel_path, 1, 1, "ARCH-008", msg))
    if is_widget and not has_fallback:
        msg = f'MCP Widget "{rel_path}" must set has_text_fallback=True.'
        diagnostics.append(_err(rel_path, 1, 1, "ARCH-008", msg))


def _lint_file(
    abs_file: Path,
    root: Path,
    src_dir_abs: Path,
    src_dir_rel: str,
    diagnostics: list[LintDiagnostic],
) -> None:
    """Parse and run all ARCH-001..011 checks on a single Python source file."""
    rel_path = abs_file.relative_to(root).as_posix()
    zone_rel = abs_file.relative_to(src_dir_abs).as_posix()
    zone = gates.classify_zone(zone_rel)
    source = abs_file.read_text(encoding="utf-8")
    source_lines = source.splitlines()

    try:
        tree = ast.parse(source, filename=rel_path)
    except SyntaxError as exc:
        msg = f"Python syntax error: {exc.msg}"
        diagnostics.append(_err(rel_path, exc.lineno or 1, exc.offset or 1, "ARCH-SYNTAX", msg))
        return

    def add_diag(node: ast.AST, rule: str, msg: str) -> None:
        line = getattr(node, "lineno", 1)
        col = getattr(node, "col_offset", 0) + 1
        diagnostics.append(_err(rel_path, line, col, rule, msg))

    is_app = zone_rel == "app.py"
    is_telemetry = zone_rel == "platform/telemetry.py"
    is_test = gates.is_test_file(zone_rel)

    if zone == "other" and not gates.is_allowed_root_entry_file(zone_rel):
        msg = (
            f'ARCH-012: Unclassified source file "{rel_path}" is outside the 6 Crux drawers '
            "(platform/, clouds/, syncs/, domain/, laws/, surface/, workers/) and root entry "
            "files (app.py, harness.py, __init__.py). Move it into the proper drawer or pass "
            "--exclude."
        )
        diagnostics.append(_err(rel_path, 1, 1, "ARCH-012", msg))

    if is_app:
        gates.check_app_composition_root_gate(tree, source_lines, rel_path, add_diag, diagnostics)
    if zone == "laws":
        gates.check_laws_readability_gate(tree, source_lines, rel_path, add_diag)

    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            _check_imports(node, zone, zone_rel, rel_path, is_app, is_test, add_diag)
        elif isinstance(node, ast.Call):
            _check_calls(node, zone, zone_rel, rel_path, is_app, is_telemetry, is_test, add_diag)
        elif isinstance(node, (ast.Attribute, ast.Name, ast.Constant)):
            _check_service_role(node, zone, zone_rel, rel_path, src_dir_rel, add_diag)

    _check_file_contracts(tree, zone_rel, rel_path, diagnostics)


def run_python_arch_lint(
    project_root: str | Path,
    src_dir: str = "src",
    excludes: list[str] | tuple[str, ...] | None = None,
) -> dict:
    """Run Crux Gate 1a architectural lint (`ARCH-000..011`) on a Python project."""
    root = Path(project_root).resolve()
    src_dir_rel = gates.normalize_src_dir(src_dir)
    src_dir_abs = root if src_dir_rel == "." else root / src_dir_rel
    files = [
        abs_file
        for abs_file in gates.walk_py_files(src_dir_abs)
        if not gates.is_excluded(
            abs_file.relative_to(root).as_posix(),
            abs_file.relative_to(src_dir_abs).as_posix(),
            excludes,
        )
    ]

    diagnostics: list[LintDiagnostic] = []
    if not files:
        msg = (
            f'Zero source files matched under "{src_dir_rel}" '
            "(fail-closed: verify --src-dir / --exclude or add Python source files)."
        )
        diagnostics.append(_err(src_dir_rel, 1, 1, "ARCH-000", msg))
        return {
            "language": "python",
            "rootDir": str(root),
            "srcDir": src_dir_rel,
            "filesChecked": 0,
            "diagnostics": [asdict(d) for d in diagnostics],
            "passed": False,
        }

    for abs_file in files:
        _lint_file(abs_file, root, src_dir_abs, src_dir_rel, diagnostics)

    return {
        "language": "python",
        "rootDir": str(root),
        "srcDir": src_dir_rel,
        "filesChecked": len(files),
        "diagnostics": [asdict(d) for d in diagnostics],
        "passed": len(files) > 0 and len(diagnostics) == 0,
    }


def _parse_cli_args(args: list[str]) -> tuple[str, str, list[str], bool]:
    as_json, src_dir, excludes, positional, idx = False, "src", [], [], 0
    while idx < len(args):
        arg = args[idx]
        if arg == "--json":
            as_json = True
        elif arg == "--src-dir" and idx + 1 < len(args):
            src_dir, idx = args[idx + 1], idx + 1
        elif arg.startswith("--src-dir="):
            src_dir = arg.split("=", 1)[1]
        elif arg == "--exclude" and idx + 1 < len(args):
            excludes.append(args[idx + 1])
            idx += 1
        elif arg.startswith("--exclude="):
            excludes.append(arg.split("=", 1)[1])
        elif not arg.startswith("--"):
            positional.append(arg)
        idx += 1
    return positional[0] if positional else ".", src_dir, excludes, as_json


def main() -> None:
    """CLI entrypoint for `python3 -m crux_py.ast_linter`."""
    target, src_dir, excludes, as_json = _parse_cli_args(sys.argv[1:])
    report = run_python_arch_lint(target, src_dir=src_dir, excludes=excludes)
    if as_json:
        print(json.dumps(report))
    else:
        print(
            f"[Gate 1a: Python AST Linter] Checked {report['filesChecked']} file(s) "
            f"in {report['rootDir']} (srcDir={report['srcDir']})"
        )
        if report["passed"]:
            print("  PASS — 0 architectural, purity, secret, PII, or CSP violations.")
        else:
            for d in report["diagnostics"]:
                print(
                    f"  ERROR {d['file']}:{d['line']}:{d['col']} [{d['rule']}] {d['message']}",
                    file=sys.stderr,
                )
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
