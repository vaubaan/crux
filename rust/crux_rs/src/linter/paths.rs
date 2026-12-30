//! Path normalization, glob matching, directory traversal, and Crux zone classification.

use std::fs;
use std::path::{Path, PathBuf};

/// Escape a string as a double-quoted JSON literal without external crates.
pub(super) fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Normalize `--src-dir` to a clean POSIX relative path (`"."` when empty).
pub(super) fn normalize_src_dir(raw: &str) -> String {
    let mut s = raw.replace('\\', "/");
    while let Some(rest) = s.strip_prefix("./") {
        s = rest.to_string();
    }
    while s.ends_with('/') {
        s.pop();
    }
    if s.is_empty() {
        ".".to_string()
    } else {
        s
    }
}

/// Glob matcher supporting `**`, `*` (single path segment), and `?` (single non-`/` char).
pub(super) fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (pn, tn) = (p.len(), t.len());
    let mut dp = vec![vec![false; tn + 1]; pn + 1];
    dp[pn][tn] = true;

    for i in (0..pn).rev() {
        let is_double_star = p[i] == '*' && i + 1 < pn && p[i + 1] == '*';
        for j in (0..=tn).rev() {
            dp[i][j] = if is_double_star {
                let next_p = if i + 2 < pn && p[i + 2] == '/' {
                    i + 3
                } else {
                    i + 2
                };
                // Match zero chars (skip `**` or `**/`) OR consume one char from text
                dp[next_p][j] || (j < tn && dp[i][j + 1])
            } else if p[i] == '*' {
                dp[i + 1][j] || (j < tn && t[j] != '/' && dp[i][j + 1])
            } else if p[i] == '?' {
                j < tn && t[j] != '/' && dp[i + 1][j + 1]
            } else {
                j < tn && p[i] == t[j] && dp[i + 1][j + 1]
            };
        }
    }
    dp[0][0]
}

/// Return `true` when `rel` or `zone_rel` matches any configured exclude pattern.
pub(super) fn is_excluded(rel: &str, zone_rel: &str, excludes: &[String]) -> bool {
    if excludes.is_empty() {
        return false;
    }
    let base = Path::new(rel)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(rel);
    for raw in excludes {
        let mut pat = raw.replace('\\', "/");
        pat = pat.trim().to_string();
        if let Some(rest) = pat.strip_prefix("./") {
            pat = rest.to_string();
        }
        if pat.is_empty() {
            continue;
        }
        if pat.contains('*') || pat.contains('?') {
            if glob_match(&pat, rel)
                || glob_match(&pat, zone_rel)
                || (!pat.contains('/') && glob_match(&pat, base))
            {
                return true;
            }
        } else if rel.contains(&pat) || zone_rel.contains(&pat) {
            return true;
        }
    }
    false
}

/// Deterministically walk all `.rs` source files under `dir`, skipping build artifacts.
pub(super) fn walk_rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for p in paths {
        let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if name == "target" || name == "node_modules" || name == "dist" || name.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            walk_rs_files(&p, out);
        } else if p.is_file() && name.ends_with(".rs") {
            out.push(p);
        }
    }
}

/// Map a source-relative POSIX path to its Crux architectural zone.
pub(super) fn classify_zone(zone_rel: &str) -> &'static str {
    if zone_rel.starts_with("platform/") {
        "platform"
    } else if zone_rel.starts_with("clouds/") {
        "clouds"
    } else if zone_rel.starts_with("syncs/") {
        "syncs"
    } else if zone_rel.starts_with("domain/") {
        "domain"
    } else if zone_rel.starts_with("laws/") {
        "laws"
    } else if zone_rel.starts_with("surface/") {
        "surface"
    } else if zone_rel.starts_with("workers/") {
        "workers"
    } else {
        "other"
    }
}

/// Return `true` strictly for privileged paths allowed to touch `SERVICE_ROLE`.
pub(super) fn is_allowed_service_role_path(zone_rel: &str) -> bool {
    if zone_rel == "platform/secrets.rs" {
        return true;
    }
    if let Some(rest) = zone_rel.strip_prefix("workers/") {
        if rest == "reconciler.rs"
            || rest.starts_with("reconciler_")
            || rest.starts_with("reconciler-")
            || rest.starts_with("reconciler/")
            || rest.starts_with("system_")
            || rest.starts_with("system-")
        {
            return true;
        }
    }
    false
}

/// Return `true` for Rust unit-test files exempt from ARCH-002 imperative print bans.
pub(super) fn is_test_file(zone_rel: &str) -> bool {
    zone_rel.ends_with("_test.rs") || zone_rel.ends_with("_tests.rs")
}

/// Return `true` for canonical Rust root entry files allowed directly under `--src-dir`.
pub(super) fn is_allowed_root_entry_file(zone_rel: &str) -> bool {
    matches!(zone_rel, "app.rs" | "harness.rs" | "lib.rs" | "main.rs") || is_test_file(zone_rel)
}

/// Return `true` strictly for paths permitted to perform external I/O or call partner SDKs.
pub(super) fn is_allowed_io_path(
    zone_rel: &str,
    zone: &str,
    is_test: bool,
    is_opted_in_main: bool,
) -> bool {
    if zone == "platform" || is_test || is_opted_in_main {
        return true;
    }
    if let Some(rest) = zone_rel.strip_prefix("clouds/") {
        if let Some((_partner, after_partner)) = rest.split_once('/') {
            return after_partner == "adapter.rs" || after_partner.starts_with("adapter/");
        }
    }
    false
}
