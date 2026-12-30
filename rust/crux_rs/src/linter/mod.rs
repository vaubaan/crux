//! Gate 1a — Crux Rust Native Architectural Purity, Secrets, PII, CSP & Law Readability Linter.
//!
//! Zero external crates. Strips Rust comments and string literals accurately before enforcing
//! `ARCH-000` through `ARCH-011`.

mod gates;
mod lexer;
mod paths;

use std::fs;
use std::path::{Path, PathBuf};

use self::gates::{check_rust_app_composition_root, check_rust_laws_readability, MAGIC_REGEX_MSG};
use self::lexer::{strip_rust_comments, strip_rust_string_literals};
use self::paths::{
    classify_zone, is_allowed_io_path, is_allowed_root_entry_file, is_allowed_service_role_path,
    is_excluded, is_test_file, json_escape, normalize_src_dir, walk_rs_files,
};

/// Single architectural lint diagnostic emitted by Gate 1a.
#[derive(Debug, Clone)]
pub struct LintDiagnostic {
    pub file: String,
    pub line: usize,
    pub col: usize,
    pub rule: String,
    pub severity: String,
    pub message: String,
}

/// Aggregated report returned by [`run_rust_arch_lint`] and [`run_rust_arch_lint_with_options`].
#[derive(Debug, Clone)]
pub struct LintReport {
    pub root_dir: String,
    pub src_dir: String,
    pub files_checked: usize,
    pub diagnostics: Vec<LintDiagnostic>,
    pub passed: bool,
}

/// Configuration options for Gate 1a Rust architectural linting.
#[derive(Debug, Clone)]
pub struct LintOptions {
    pub src_dir: String,
    pub excludes: Vec<String>,
    pub allow_cli_main: bool,
}

impl Default for LintOptions {
    fn default() -> Self {
        Self {
            src_dir: "src".to_string(),
            excludes: Vec::new(),
            allow_cli_main: false,
        }
    }
}

impl LintReport {
    /// Serialize this lint report as compact JSON matching the polyglot linter schema.
    pub fn to_json(&self) -> String {
        let mut s = String::new();
        s.push_str("{\"language\":\"rust\",\"rootDir\":");
        s.push_str(&json_escape(&self.root_dir));
        s.push_str(",\"srcDir\":");
        s.push_str(&json_escape(&self.src_dir));
        s.push_str(&format!(
            ",\"filesChecked\":{},\"diagnostics\":[",
            self.files_checked
        ));
        for (idx, d) in self.diagnostics.iter().enumerate() {
            if idx > 0 {
                s.push(',');
            }
            s.push_str("{\"file\":");
            s.push_str(&json_escape(&d.file));
            s.push_str(&format!(",\"line\":{},\"col\":{},\"rule\":", d.line, d.col));
            s.push_str(&json_escape(&d.rule));
            s.push_str(",\"severity\":");
            s.push_str(&json_escape(&d.severity));
            s.push_str(",\"message\":");
            s.push_str(&json_escape(&d.message));
            s.push('}');
        }
        s.push_str(&format!("],\"passed\":{}}}", self.passed));
        s
    }
}

const ENV_PATTERNS: &[&str] = &[
    "std::env::var",
    "env::var(",
    "env::vars(",
    "dotenvy",
    "dotenv::",
];

const OUTPUT_PATTERNS: &[&str] = &[
    "println!(",
    "eprintln!(",
    "dbg!(",
    "print!(",
    "eprint!(",
    "log::",
    "tracing::",
];

const NONDETERMINISTIC_PATTERNS: &[&str] = &[
    "SystemTime::now",
    "Instant::now",
    "Utc::now",
    "rand::",
    "Uuid::new_v4",
];

const IMPURE_IO_PATTERNS: &[&str] = &[
    "std::fs",
    "std::net",
    "tokio::fs",
    "tokio::net",
    "reqwest::",
    "ureq::",
    "hyper::",
    "sqlx::",
    "diesel::",
    "tokio_postgres::",
    "redis::",
    "mongodb::",
    "stripe::",
];

const REGEX_CALL_PATTERNS: &[&str] = &["Regex::new", "RegexBuilder::new", "RegexSet::new"];

struct FileContext<'a> {
    rel: &'a str,
    zone_rel: &'a str,
    zone: &'a str,
    src_dir_rel: &'a str,
    is_telemetry: bool,
    is_test: bool,
    is_opted_in_main: bool,
    is_app: bool,
}

#[derive(Default)]
struct ContractFlags {
    has_field_classifications: bool,
    has_allowed_domains: bool,
    has_text_fallback_true: bool,
}

fn push_diag(
    diagnostics: &mut Vec<LintDiagnostic>,
    file: &str,
    line: usize,
    col: usize,
    rule: &str,
    message: String,
) {
    diagnostics.push(LintDiagnostic {
        file: file.to_string(),
        line,
        col,
        rule: rule.to_string(),
        severity: "error".to_string(),
        message,
    });
}

fn is_preceded_by_ident(haystack: &str, col: usize) -> bool {
    col > 0 && {
        let prev = haystack.as_bytes()[col - 1];
        prev.is_ascii_alphanumeric() || prev == b'_'
    }
}

fn is_preceded_by_path(haystack: &str, col: usize) -> bool {
    col > 0 && {
        let prev = haystack.as_bytes()[col - 1];
        prev == b':' || prev.is_ascii_alphanumeric() || prev == b'_'
    }
}

fn extract_use_spec(trimmed: &str) -> Option<&str> {
    trimmed
        .strip_prefix("use ")
        .or_else(|| trimmed.strip_prefix("pub use "))
        .or_else(|| trimmed.strip_prefix("pub(crate) use "))
        .map(|rest| rest.trim_end_matches(';').trim())
}

fn check_env_and_output(
    ctx: &FileContext<'_>,
    line_no: usize,
    line: &str,
    line_no_str: &str,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    // ARCH-001: Ban std::env::var / env::var / dotenvy outside platform/secrets.rs
    if ctx.zone_rel != "platform/secrets.rs" {
        for pat in ENV_PATTERNS {
            if let Some(col) = line.find(pat) {
                let msg = format!(
                    "Direct environment access \"{pat}\" is forbidden outside \
                     {}/platform/secrets.rs.",
                    ctx.src_dir_rel
                );
                push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-001", msg);
            }
        }
    }

    // ARCH-002: Ban raw println!/eprintln!/dbg!/print!/eprint!/log::/tracing:: across all zones
    // except platform/telemetry.rs, test files, and main.rs when explicitly opted in.
    if !ctx.is_telemetry && !ctx.is_test && !ctx.is_opted_in_main {
        for pat in OUTPUT_PATTERNS {
            if let Some(col) = line_no_str.find(pat) {
                if !is_preceded_by_ident(line_no_str, col) {
                    let msg = format!(
                        "Imperative output \"{pat}\" is forbidden in \"{}\" (structured \
                         redacted logs must route through platform/telemetry.rs to prevent \
                         PII/secret leaks).",
                        ctx.rel
                    );
                    push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-002", msg);
                }
            }
        }
    }
}

fn check_purity_and_io(
    ctx: &FileContext<'_>,
    line_no: usize,
    line: &str,
    line_no_str: &str,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    // ARCH-003: Ban nondeterminism inside syncs/ and domain/
    if ctx.zone == "syncs" || ctx.zone == "domain" {
        for pat in NONDETERMINISTIC_PATTERNS {
            if let Some(col) = line.find(pat) {
                let msg = format!(
                    "Nondeterministic call \"{pat}\" is forbidden inside {}/ \
                     (breaks DST determinism).",
                    ctx.zone
                );
                push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-003", msg);
            }
        }
    }

    // ARCH-004: Ban direct I/O and external SDKs everywhere outside clouds/*/adapter.rs & platform/
    if !ctx.is_app && !is_allowed_io_path(ctx.zone_rel, ctx.zone, ctx.is_test, ctx.is_opted_in_main)
    {
        let scope_label = if ctx.zone == "other" {
            format!("\"{}\"", ctx.rel)
        } else {
            format!("{}/", ctx.zone)
        };
        for pat in IMPURE_IO_PATTERNS {
            if let Some(col) = line_no_str.find(pat) {
                if !is_preceded_by_path(line_no_str, col) {
                    let msg = format!(
                        "Impure I/O or external SDK \"{pat}\" is forbidden inside {scope_label} \
                         (move to clouds/*/adapter.rs)."
                    );
                    push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-004", msg);
                }
            }
        }
    }

    // ARCH-011: Ban inline regexes and direct I/O/SDKs inside src/app.rs
    if ctx.is_app {
        for pat in REGEX_CALL_PATTERNS {
            if let Some(col) = line_no_str.find(pat) {
                let msg = format!(
                    "ARCH-011: Inline magic regex \"{pat}\" is forbidden in Composition Root \
                     \"{}\". Move pattern/validation logic into src/domain/.",
                    ctx.rel
                );
                push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-011", msg);
            }
        }
        for pat in IMPURE_IO_PATTERNS {
            if let Some(col) = line_no_str.find(pat) {
                if !is_preceded_by_path(line_no_str, col) {
                    let msg = format!(
                        "ARCH-011: Direct I/O or external SDK \"{pat}\" is forbidden in \
                         Composition Root \"{}\" (move to clouds/*/adapter.rs).",
                        ctx.rel
                    );
                    push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-011", msg);
                }
            }
        }
    }
}

fn check_imports_and_surface(
    ctx: &FileContext<'_>,
    line_no: usize,
    trimmed: &str,
    line_no_str: &str,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    if let Some(spec) = extract_use_spec(trimmed) {
        if ctx.is_app && (spec == "regex" || spec.starts_with("regex::")) {
            let msg = format!(
                "ARCH-011: Inline regex import \"use {spec}\" is forbidden in Composition Root \
                 \"{}\". Move pattern/validation logic into src/domain/.",
                ctx.rel
            );
            push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-011", msg);
        }
        if ctx.zone == "syncs" || ctx.zone == "domain" {
            if trimmed.contains("::adapter") || trimmed.contains("::fake") {
                let msg = format!(
                    "{}/ must depend only on contract, never on adapter/fake ({trimmed}).",
                    ctx.zone
                );
                push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-005", msg);
            }
            if trimmed.contains("platform::secrets") {
                let msg = format!("{}/ cannot import platform::secrets.", ctx.zone);
                push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-005", msg);
            }
            if trimmed.contains("surface::") {
                let msg = format!("{}/ cannot depend on surface/.", ctx.zone);
                push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-005", msg);
            }
        }
        if ctx.zone == "domain" && trimmed.contains("syncs::") {
            let msg = "domain/ must stay pure and cannot import syncs/.".to_string();
            push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-005", msg);
        }
        if ctx.zone == "surface" {
            let targets_syncs = spec.contains("syncs::")
                || spec.ends_with("::syncs")
                || spec == "syncs"
                || spec.contains("::syncs{")
                || spec.contains("::syncs ");
            let targets_cloud_adapter = spec.contains("clouds::")
                && (spec.contains("::adapter")
                    || spec.contains("{adapter")
                    || spec.contains(", adapter"));
            if targets_syncs || targets_cloud_adapter {
                let msg = format!(
                    "ARCH-010: src/surface/ cannot bypass the Composition Root by importing \
                     \"{spec}\" directly. Route commands through app.dispatch(...) in src/app.rs."
                );
                push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-010", msg);
            }
        }
        if ctx.zone_rel.starts_with("surface/widgets/")
            && (trimmed.contains("laws::")
                || trimmed.contains("syncs::")
                || trimmed.contains("platform::secrets")
                || trimmed.contains("::adapter"))
        {
            let msg = format!(
                "MCP Widget \"{}\" cannot import server/law/secret module ({trimmed}).",
                ctx.rel
            );
            push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-005", msg);
        }
    } else if ctx.zone == "surface" {
        if let Some(col) = line_no_str
            .find("crate::syncs::")
            .or_else(|| line_no_str.find("super::syncs::"))
        {
            let spec = line_no_str[col..]
                .split(|c: char| c.is_whitespace() || matches!(c, '(' | ';' | ',' | ')'))
                .next()
                .unwrap_or("syncs");
            let msg = format!(
                "ARCH-010: src/surface/ cannot bypass the Composition Root by importing \
                 \"{spec}\" directly. Route commands through app.dispatch(...) in src/app.rs."
            );
            push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-010", msg);
        } else if line_no_str.contains("clouds::") && line_no_str.contains("::adapter::") {
            let col = line_no_str.find("clouds::").unwrap_or(0);
            let spec = line_no_str[col..]
                .split(|c: char| c.is_whitespace() || matches!(c, '(' | ';' | ',' | ')'))
                .next()
                .unwrap_or("clouds/*/adapter");
            let msg = format!(
                "ARCH-010: src/surface/ cannot bypass the Composition Root by importing \
                 \"{spec}\" directly. Route commands through app.dispatch(...) in src/app.rs."
            );
            push_diag(diagnostics, ctx.rel, line_no, col + 1, "ARCH-010", msg);
        }
    }
}

fn check_service_role_and_law_regex(
    ctx: &FileContext<'_>,
    line_no: usize,
    line: &str,
    line_no_str: &str,
    contracts: &mut ContractFlags,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    // ARCH-006: Isolate SERVICE_ROLE (allow defensive string literals in laws/)
    let check_target = if ctx.zone == "laws" {
        line_no_str
    } else {
        line
    };
    let upper = check_target.to_uppercase();
    if (upper.contains("SERVICE_ROLE") || upper.contains("SERVICEROLEKEY"))
        && !is_allowed_service_role_path(ctx.zone_rel)
    {
        let msg = format!(
            "Privileged Supabase SERVICE_ROLE reference is forbidden in \"{}\" \
             (restricted strictly to platform/secrets.rs, workers/reconciler*, \
             workers/system-*).",
            ctx.rel
        );
        push_diag(diagnostics, ctx.rel, line_no, 1, "ARCH-006", msg);
    }

    // ARCH-007 & ARCH-008 markers
    if ctx.zone_rel.ends_with("/contract.rs") && line.contains("FIELD_CLASSIFICATIONS") {
        contracts.has_field_classifications = true;
    }
    if ctx.zone_rel.ends_with("_widget.rs") {
        if line.contains("allowed_domains") && line.contains('&') && line.contains('[') {
            contracts.has_allowed_domains = true;
        }
        if line.contains("has_text_fallback") && line.contains("true") {
            contracts.has_text_fallback_true = true;
        }
    }

    // ARCH-009: Ban inline magic regexes inside laws/
    if ctx.zone == "laws" {
        for pat in REGEX_CALL_PATTERNS {
            if let Some(col) = line_no_str.find(pat) {
                push_diag(
                    diagnostics,
                    ctx.rel,
                    line_no,
                    col + 1,
                    "ARCH-009",
                    MAGIC_REGEX_MSG.to_string(),
                );
            }
        }
    }
}

fn check_file_contracts(
    ctx: &FileContext<'_>,
    contracts: &ContractFlags,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    if ctx.zone_rel.starts_with("clouds/")
        && ctx.zone_rel.ends_with("/contract.rs")
        && !contracts.has_field_classifications
    {
        let msg = format!(
            "Cloud contract \"{}\" must export FIELD_CLASSIFICATIONS tagging fields as \
             Public | Internal | Pii | Secret.",
            ctx.rel
        );
        push_diag(diagnostics, ctx.rel, 1, 1, "ARCH-007", msg);
    }

    if ctx.zone_rel.starts_with("surface/widgets/") && ctx.zone_rel.ends_with("_widget.rs") {
        if !contracts.has_allowed_domains {
            let msg = format!(
                "MCP Widget \"{}\" must explicitly declare allowed_domains CSP slice.",
                ctx.rel
            );
            push_diag(diagnostics, ctx.rel, 1, 1, "ARCH-008", msg);
        }
        if !contracts.has_text_fallback_true {
            let msg = format!(
                "MCP Widget \"{}\" must set has_text_fallback: true.",
                ctx.rel
            );
            push_diag(diagnostics, ctx.rel, 1, 1, "ARCH-008", msg);
        }
    }
}

fn lint_file(
    abs: &Path,
    root: &Path,
    src_dir_abs: &Path,
    src_dir_rel: &str,
    options: &LintOptions,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    let rel = abs
        .strip_prefix(root)
        .unwrap_or(abs)
        .to_string_lossy()
        .replace('\\', "/");
    let zone_rel = abs
        .strip_prefix(src_dir_abs)
        .unwrap_or(abs)
        .to_string_lossy()
        .replace('\\', "/");
    let zone = classify_zone(&zone_rel);
    let raw = fs::read_to_string(abs).unwrap_or_default();
    let cleaned = strip_rust_comments(&raw);
    let no_strings = strip_rust_string_literals(&cleaned);

    let ctx = FileContext {
        rel: &rel,
        zone_rel: &zone_rel,
        zone,
        src_dir_rel,
        is_telemetry: zone_rel == "platform/telemetry.rs",
        is_test: is_test_file(&zone_rel),
        is_opted_in_main: options.allow_cli_main && zone_rel == "main.rs",
        is_app: zone_rel == "app.rs",
    };

    if ctx.zone == "other" && !is_allowed_root_entry_file(ctx.zone_rel) {
        let msg = format!(
            "ARCH-012: Unclassified source file \"{}\" is outside the 6 Crux drawers \
             (platform/, clouds/, syncs/, domain/, laws/, surface/, workers/) and root entry \
             files (app.rs, harness.rs, lib.rs, main.rs). Move it into the proper drawer or \
             pass --exclude.",
            ctx.rel
        );
        push_diag(diagnostics, ctx.rel, 1, 1, "ARCH-012", msg);
    }

    let mut contracts = ContractFlags::default();

    for (idx, (line, line_no_str)) in cleaned.lines().zip(no_strings.lines()).enumerate() {
        let line_no = idx + 1;
        let trimmed = line.trim();
        check_env_and_output(&ctx, line_no, line, line_no_str, diagnostics);
        check_purity_and_io(&ctx, line_no, line, line_no_str, diagnostics);
        check_imports_and_surface(&ctx, line_no, trimmed, line_no_str, diagnostics);
        check_service_role_and_law_regex(
            &ctx,
            line_no,
            line,
            line_no_str,
            &mut contracts,
            diagnostics,
        );
    }

    if ctx.zone == "laws" {
        check_rust_laws_readability(ctx.rel, &cleaned, &no_strings, diagnostics);
    }
    if ctx.is_app {
        check_rust_app_composition_root(ctx.rel, &cleaned, &no_strings, diagnostics);
    }
    check_file_contracts(&ctx, &contracts, diagnostics);
}

/// Run Gate 1a architectural lint (`ARCH-000..011`) on `project_root` with default options.
pub fn run_rust_arch_lint(project_root: &Path) -> LintReport {
    run_rust_arch_lint_with_options(project_root, &LintOptions::default())
}

/// Run Gate 1a architectural lint (`ARCH-000..011`) on `project_root` with custom [`LintOptions`].
pub fn run_rust_arch_lint_with_options(project_root: &Path, options: &LintOptions) -> LintReport {
    let root = fs::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
    let src_dir_rel = normalize_src_dir(&options.src_dir);
    let src_dir_abs = if src_dir_rel == "." {
        root.clone()
    } else {
        root.join(&src_dir_rel)
    };

    let mut all_files = Vec::new();
    walk_rs_files(&src_dir_abs, &mut all_files);

    let files: Vec<PathBuf> = all_files
        .into_iter()
        .filter(|abs| {
            let rel = abs
                .strip_prefix(&root)
                .unwrap_or(abs)
                .to_string_lossy()
                .replace('\\', "/");
            let zone_rel = abs
                .strip_prefix(&src_dir_abs)
                .unwrap_or(abs)
                .to_string_lossy()
                .replace('\\', "/");
            !is_excluded(&rel, &zone_rel, &options.excludes)
        })
        .collect();

    let mut diagnostics = Vec::new();

    if files.is_empty() {
        let msg = format!(
            "Zero source files matched under \"{src_dir_rel}\" \
             (fail-closed: verify --src-dir / --exclude or add Rust source files)."
        );
        push_diag(&mut diagnostics, &src_dir_rel, 1, 1, "ARCH-000", msg);
        return LintReport {
            root_dir: root.to_string_lossy().to_string(),
            src_dir: src_dir_rel,
            files_checked: 0,
            diagnostics,
            passed: false,
        };
    }

    for abs in &files {
        lint_file(
            abs,
            &root,
            &src_dir_abs,
            &src_dir_rel,
            options,
            &mut diagnostics,
        );
    }

    let passed = !files.is_empty() && diagnostics.is_empty();
    LintReport {
        root_dir: root.to_string_lossy().to_string(),
        src_dir: src_dir_rel,
        files_checked: files.len(),
        diagnostics,
        passed,
    }
}
