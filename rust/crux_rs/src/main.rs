use std::env;
use std::path::Path;
use std::process;

use crux_rs::linter::{run_rust_arch_lint_with_options, LintOptions};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut as_json = false;
    let mut options = LintOptions::default();
    let mut positional: Vec<String> = Vec::new();

    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if arg == "--json" {
            as_json = true;
            i += 1;
        } else if arg == "--allow-cli-main" {
            options.allow_cli_main = true;
            i += 1;
        } else if arg == "--src-dir" && i + 1 < args.len() {
            options.src_dir = args[i + 1].clone();
            i += 2;
        } else if let Some(val) = arg.strip_prefix("--src-dir=") {
            options.src_dir = val.to_string();
            i += 1;
        } else if arg == "--exclude" && i + 1 < args.len() {
            options.excludes.push(args[i + 1].clone());
            i += 2;
        } else if let Some(val) = arg.strip_prefix("--exclude=") {
            options.excludes.push(val.to_string());
            i += 1;
        } else if arg.starts_with("--") {
            i += 1;
        } else if arg != "lint" {
            positional.push(arg.clone());
            i += 1;
        } else {
            i += 1;
        }
    }

    let target = positional.first().map(String::as_str).unwrap_or(".");
    let report = run_rust_arch_lint_with_options(Path::new(target), &options);
    if as_json {
        println!("{}", report.to_json());
    } else {
        println!(
            "[Gate 1a: Rust Linter] Checked {} file(s) in {} (srcDir={})",
            report.files_checked, report.root_dir, report.src_dir
        );
        if report.passed {
            println!("  PASS — 0 architectural, purity, secret, PII, or CSP violations.");
        } else {
            for d in &report.diagnostics {
                eprintln!(
                    "  ERROR {}:{}:{} [{}] {}",
                    d.file, d.line, d.col, d.rule, d.message
                );
            }
        }
    }
    process::exit(if report.passed { 0 } else { 1 });
}
