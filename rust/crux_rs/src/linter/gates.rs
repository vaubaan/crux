//! Structural token-stream gates: ARCH-009 (Law Readability) & ARCH-011 (Thin Composition Root).

use super::lexer::{tokenize_rust, RsToken, RsTokenKind};
use super::LintDiagnostic;

const LAW_MAX_LINES: usize = 20;
const LAW_MAX_NESTING: usize = 2;
const APP_MAX_LINES: usize = 120;

pub(super) const MAGIC_REGEX_MSG: &str = concat!(
    "ARCH-009: Magic regex forbidden in src/laws/. ",
    "Use declared FIELD_CLASSIFICATIONS allowlists and known sensitive value checks instead."
);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BraceKind {
    FnBody,
    ControlFlow,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PendingCf {
    IfOrWhile {
        line: usize,
        col: usize,
        waiting_for_eq: bool,
        is_else_if: bool,
        p: usize,
        b: usize,
    },
    For {
        line: usize,
        col: usize,
        saw_in: bool,
        p: usize,
        b: usize,
    },
    LoopOrMatch {
        line: usize,
        col: usize,
        p: usize,
        b: usize,
    },
    Else {
        p: usize,
        b: usize,
    },
}

struct FnFrame {
    name: String,
    start_line: usize,
    start_col: usize,
    cf_depth: usize,
    braces: Vec<BraceKind>,
    paren_depth: usize,
    bracket_depth: usize,
    pending_cf: Option<PendingCf>,
    just_saw_else: bool,
}

/// If `tokens[idx]` starts a concrete `fn <name> ... {` item, return `(name, lbrace_index)`.
fn find_fn_body_lbrace(tokens: &[RsToken], idx: usize) -> Option<(&str, usize)> {
    let RsTokenKind::Ident(ref word) = tokens[idx].kind else {
        return None;
    };
    if word != "fn" {
        return None;
    }
    let Some(RsToken {
        kind: RsTokenKind::Ident(ref fn_name),
        ..
    }) = tokens.get(idx + 1)
    else {
        return None;
    };

    let mut j = idx + 2;
    let mut p_depth = 0usize;
    let mut b_depth = 0usize;
    while j < tokens.len() {
        match tokens[j].kind {
            RsTokenKind::LParen => p_depth += 1,
            RsTokenKind::RParen => p_depth = p_depth.saturating_sub(1),
            RsTokenKind::LBracket => b_depth += 1,
            RsTokenKind::RBracket => b_depth = b_depth.saturating_sub(1),
            RsTokenKind::Semi if p_depth == 0 && b_depth == 0 => return None,
            RsTokenKind::LBrace if p_depth == 0 && b_depth == 0 => {
                return Some((fn_name.as_str(), j));
            }
            _ => {}
        }
        j += 1;
    }
    None
}

/// Enforce ARCH-009 on `src/laws/`: every function must stay `<= 20` lines and `<= 2` nesting.
pub(super) fn check_rust_laws_readability(
    rel: &str,
    cleaned: &str,
    no_strings: &str,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    let cleaned_lines: Vec<&str> = cleaned.lines().collect();
    let tokens = tokenize_rust(no_strings);
    let mut fn_stack: Vec<FnFrame> = Vec::new();
    let mut idx = 0usize;

    while idx < tokens.len() {
        let tok = &tokens[idx];

        if let Some((fn_name, body_idx)) = find_fn_body_lbrace(&tokens, idx) {
            if let Some(parent) = fn_stack.last_mut() {
                parent.just_saw_else = false;
            }
            fn_stack.push(FnFrame {
                name: fn_name.to_string(),
                start_line: tok.line,
                start_col: tok.col,
                cf_depth: 0,
                braces: vec![BraceKind::FnBody],
                paren_depth: 0,
                bracket_depth: 0,
                pending_cf: None,
                just_saw_else: false,
            });
            idx = body_idx + 1;
            continue;
        }

        if let Some(frame) = fn_stack.last_mut() {
            match &tok.kind {
                RsTokenKind::LParen => {
                    frame.paren_depth += 1;
                    frame.just_saw_else = false;
                }
                RsTokenKind::RParen => {
                    frame.paren_depth = frame.paren_depth.saturating_sub(1);
                    frame.just_saw_else = false;
                }
                RsTokenKind::LBracket => {
                    frame.bracket_depth += 1;
                    frame.just_saw_else = false;
                }
                RsTokenKind::RBracket => {
                    frame.bracket_depth = frame.bracket_depth.saturating_sub(1);
                    frame.just_saw_else = false;
                }
                RsTokenKind::Ident(word) if word == "else" => {
                    let next_is_if = matches!(
                        tokens.get(idx + 1),
                        Some(RsToken {
                            kind: RsTokenKind::Ident(w),
                            ..
                        }) if w == "if"
                    );
                    if next_is_if {
                        frame.just_saw_else = true;
                    } else {
                        frame.just_saw_else = false;
                        frame.pending_cf = Some(PendingCf::Else {
                            p: frame.paren_depth,
                            b: frame.bracket_depth,
                        });
                    }
                }
                RsTokenKind::Ident(word) if word == "if" || word == "while" => {
                    let is_else_if = word == "if" && frame.just_saw_else;
                    frame.just_saw_else = false;
                    let waiting_for_eq = matches!(
                        tokens.get(idx + 1),
                        Some(RsToken {
                            kind: RsTokenKind::Ident(w),
                            ..
                        }) if w == "let"
                    );
                    frame.pending_cf = Some(PendingCf::IfOrWhile {
                        line: tok.line,
                        col: tok.col,
                        waiting_for_eq,
                        is_else_if,
                        p: frame.paren_depth,
                        b: frame.bracket_depth,
                    });
                }
                RsTokenKind::Ident(word) if word == "let" => {
                    frame.just_saw_else = false;
                    if let Some(PendingCf::IfOrWhile {
                        ref mut waiting_for_eq,
                        p,
                        b,
                        ..
                    }) = frame.pending_cf
                    {
                        if frame.paren_depth == p && frame.bracket_depth == b {
                            *waiting_for_eq = true;
                        }
                    }
                }
                RsTokenKind::Eq => {
                    frame.just_saw_else = false;
                    if let Some(PendingCf::IfOrWhile {
                        ref mut waiting_for_eq,
                        p,
                        b,
                        ..
                    }) = frame.pending_cf
                    {
                        if frame.paren_depth == p && frame.bracket_depth == b {
                            *waiting_for_eq = false;
                        }
                    }
                }
                RsTokenKind::Ident(word) if word == "for" => {
                    frame.just_saw_else = false;
                    frame.pending_cf = Some(PendingCf::For {
                        line: tok.line,
                        col: tok.col,
                        saw_in: false,
                        p: frame.paren_depth,
                        b: frame.bracket_depth,
                    });
                }
                RsTokenKind::Ident(word) if word == "in" => {
                    frame.just_saw_else = false;
                    if let Some(PendingCf::For {
                        ref mut saw_in,
                        p,
                        b,
                        ..
                    }) = frame.pending_cf
                    {
                        if frame.paren_depth == p && frame.bracket_depth == b {
                            *saw_in = true;
                        }
                    }
                }
                RsTokenKind::Ident(word) if word == "loop" || word == "match" => {
                    frame.just_saw_else = false;
                    frame.pending_cf = Some(PendingCf::LoopOrMatch {
                        line: tok.line,
                        col: tok.col,
                        p: frame.paren_depth,
                        b: frame.bracket_depth,
                    });
                }
                RsTokenKind::FatArrow | RsTokenKind::Semi => {
                    frame.just_saw_else = false;
                    let should_clear = match frame.pending_cf {
                        Some(
                            PendingCf::IfOrWhile { p, b, .. }
                            | PendingCf::For { p, b, .. }
                            | PendingCf::LoopOrMatch { p, b, .. }
                            | PendingCf::Else { p, b },
                        ) => frame.paren_depth == p && frame.bracket_depth == b,
                        None => false,
                    };
                    if should_clear {
                        frame.pending_cf = None;
                    }
                }
                RsTokenKind::LBrace => {
                    frame.just_saw_else = false;
                    let cf_match: Option<Option<(usize, usize)>> = match frame.pending_cf {
                        Some(PendingCf::IfOrWhile {
                            line,
                            col,
                            waiting_for_eq: false,
                            is_else_if,
                            p,
                            b,
                        }) if p == frame.paren_depth && b == frame.bracket_depth => {
                            Some(if is_else_if { None } else { Some((line, col)) })
                        }
                        Some(PendingCf::For {
                            line,
                            col,
                            saw_in: true,
                            p,
                            b,
                        }) if p == frame.paren_depth && b == frame.bracket_depth => {
                            Some(Some((line, col)))
                        }
                        Some(PendingCf::LoopOrMatch { line, col, p, b })
                            if p == frame.paren_depth && b == frame.bracket_depth =>
                        {
                            Some(Some((line, col)))
                        }
                        Some(PendingCf::Else { p, b })
                            if p == frame.paren_depth && b == frame.bracket_depth =>
                        {
                            Some(None)
                        }
                        _ => None,
                    };
                    if let Some(report_loc) = cf_match {
                        frame.pending_cf = None;
                        frame.braces.push(BraceKind::ControlFlow);
                        frame.cf_depth += 1;
                        if frame.cf_depth > LAW_MAX_NESTING {
                            if let Some((cf_line, cf_col)) = report_loc {
                                let msg = format!(
                                    "ARCH-009: Control-flow nesting depth {} exceeds max {} \
                                     in \"{rel}\" (src/laws/). Extract a named helper predicate.",
                                    frame.cf_depth, LAW_MAX_NESTING
                                );
                                diagnostics.push(LintDiagnostic {
                                    file: rel.to_string(),
                                    line: cf_line,
                                    col: cf_col,
                                    rule: "ARCH-009".to_string(),
                                    severity: "error".to_string(),
                                    message: msg,
                                });
                            }
                        }
                    } else {
                        frame.braces.push(BraceKind::Other);
                    }
                }
                RsTokenKind::RBrace => {
                    frame.just_saw_else = false;
                    match frame.braces.pop() {
                        Some(BraceKind::ControlFlow) => {
                            frame.cf_depth = frame.cf_depth.saturating_sub(1);
                        }
                        Some(BraceKind::Other) => {}
                        Some(BraceKind::FnBody) => {
                            let end_line = tok.line;
                            let finished = fn_stack.pop().unwrap();
                            let non_empty_lines = cleaned_lines
                                .iter()
                                .skip(finished.start_line.saturating_sub(1))
                                .take(end_line.saturating_sub(finished.start_line) + 1)
                                .filter(|l| !l.trim().is_empty())
                                .count();
                            if non_empty_lines > LAW_MAX_LINES {
                                let msg = format!(
                                    "ARCH-009: Function \"{}\" in src/laws/ has {} non-empty \
                                     lines (max {}). Decompose into small, plain-English law \
                                     helpers.",
                                    finished.name, non_empty_lines, LAW_MAX_LINES
                                );
                                diagnostics.push(LintDiagnostic {
                                    file: rel.to_string(),
                                    line: finished.start_line,
                                    col: finished.start_col,
                                    rule: "ARCH-009".to_string(),
                                    severity: "error".to_string(),
                                    message: msg,
                                });
                            }
                        }
                        None => {}
                    }
                }
                _ => {
                    frame.just_saw_else = false;
                }
            }
        }

        idx += 1;
    }
}

/// Enforce ARCH-011 on `src/app.rs`: `<= 120` code lines and zero imperative loops.
pub(super) fn check_rust_app_composition_root(
    rel: &str,
    cleaned: &str,
    no_strings: &str,
    diagnostics: &mut Vec<LintDiagnostic>,
) {
    let non_empty_lines = cleaned.lines().filter(|l| !l.trim().is_empty()).count();
    if non_empty_lines > APP_MAX_LINES {
        let msg = format!(
            "ARCH-011: Composition Root \"{rel}\" has {non_empty_lines} non-empty code lines \
             (max {APP_MAX_LINES}). Keep src/app.rs a thin wiring manifest; move syncs to \
             src/syncs/ and simulation helpers to src/harness.rs."
        );
        diagnostics.push(LintDiagnostic {
            file: rel.to_string(),
            line: 1,
            col: 1,
            rule: "ARCH-011".to_string(),
            severity: "error".to_string(),
            message: msg,
        });
    }

    let tokens = tokenize_rust(no_strings);
    let mut in_impl_header = false;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;

    for (idx, tok) in tokens.iter().enumerate() {
        match &tok.kind {
            RsTokenKind::LParen => paren_depth += 1,
            RsTokenKind::RParen => paren_depth = paren_depth.saturating_sub(1),
            RsTokenKind::LBracket => bracket_depth += 1,
            RsTokenKind::RBracket => bracket_depth = bracket_depth.saturating_sub(1),
            RsTokenKind::LBrace | RsTokenKind::Semi if paren_depth == 0 && bracket_depth == 0 => {
                in_impl_header = false;
            }
            RsTokenKind::Ident(word) if word == "impl" => {
                in_impl_header = true;
            }
            RsTokenKind::Ident(word) if word == "while" || word == "loop" => {
                let msg = format!(
                    "ARCH-011: Imperative `{word}` loop is forbidden in Composition Root \
                     \"{rel}\". Keep src/app.rs purely declarative wiring; move logic to \
                     src/syncs/, src/domain/, or src/harness.rs."
                );
                diagnostics.push(LintDiagnostic {
                    file: rel.to_string(),
                    line: tok.line,
                    col: tok.col,
                    rule: "ARCH-011".to_string(),
                    severity: "error".to_string(),
                    message: msg,
                });
            }
            RsTokenKind::Ident(word) if word == "for" && !in_impl_header => {
                let mut j = idx + 1;
                let mut p = 0usize;
                let mut b = 0usize;
                let mut is_for_loop = false;
                while j < tokens.len() {
                    match &tokens[j].kind {
                        RsTokenKind::LParen => p += 1,
                        RsTokenKind::RParen => p = p.saturating_sub(1),
                        RsTokenKind::LBracket => b += 1,
                        RsTokenKind::RBracket => b = b.saturating_sub(1),
                        RsTokenKind::LBrace | RsTokenKind::Semi if p == 0 && b == 0 => break,
                        RsTokenKind::Ident(w) if w == "in" && p == 0 && b == 0 => {
                            is_for_loop = true;
                            break;
                        }
                        _ => {}
                    }
                    j += 1;
                }
                if is_for_loop {
                    let msg = format!(
                        "ARCH-011: Imperative `for` loop is forbidden in Composition Root \
                         \"{rel}\". Keep src/app.rs purely declarative wiring; move logic to \
                         src/syncs/, src/domain/, or src/harness.rs."
                    );
                    diagnostics.push(LintDiagnostic {
                        file: rel.to_string(),
                        line: tok.line,
                        col: tok.col,
                        rule: "ARCH-011".to_string(),
                        severity: "error".to_string(),
                        message: msg,
                    });
                }
            }
            _ => {}
        }
    }
}
