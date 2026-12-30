//! Lightweight Rust comment stripper, string-literal scrubber, and token lexer (`std` only).

/// Token kind emitted by [`tokenize_rust`] for structural gate analysis.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum RsTokenKind {
    Ident(String),
    LBrace,
    RBrace,
    LParen,
    RParen,
    LBracket,
    RBracket,
    Semi,
    Eq,
    FatArrow,
    Other,
}

/// Positioned token with 1-based line and column coordinates.
#[derive(Debug, Clone)]
pub(super) struct RsToken {
    pub(super) kind: RsTokenKind,
    pub(super) line: usize,
    pub(super) col: usize,
}

/// Strip `//` and nested `/* ... */` comments while preserving newlines so line numbers stay exact.
pub(super) fn strip_rust_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = String::with_capacity(src.len());
    let mut i = 0;
    let mut in_string = false;
    let mut raw_hashes: Option<usize> = None;
    let mut block_depth: usize = 0;

    while i < bytes.len() {
        let b = bytes[i];
        if block_depth > 0 {
            if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
                block_depth += 1;
                out.push_str("  ");
                i += 2;
            } else if b == b'*' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
                block_depth -= 1;
                out.push_str("  ");
                i += 2;
            } else {
                out.push(if b == b'\n' { '\n' } else { ' ' });
                i += 1;
            }
            continue;
        }

        if let Some(hashes) = raw_hashes {
            out.push(b as char);
            if b == b'"' {
                let mut k = 0;
                while k < hashes && i + 1 + k < bytes.len() && bytes[i + 1 + k] == b'#' {
                    k += 1;
                }
                if k == hashes {
                    for _ in 0..hashes {
                        out.push('#');
                    }
                    raw_hashes = None;
                    i += 1 + hashes;
                    continue;
                }
            }
            i += 1;
            continue;
        }

        if in_string {
            out.push(b as char);
            if b == b'\\' && i + 1 < bytes.len() {
                out.push(bytes[i + 1] as char);
                i += 2;
                continue;
            }
            if b == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        // Check for raw string literal `r"..."` or `r#"..."#`
        if b == b'r' {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j] == b'#' {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'"' {
                let hashes = j - (i + 1);
                for ch in &bytes[i..=j] {
                    out.push(*ch as char);
                }
                raw_hashes = Some(hashes);
                i = j + 1;
                continue;
            }
        }

        if b == b'"' {
            in_string = true;
            out.push('"');
            i += 1;
        } else if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            while i < bytes.len() && bytes[i] != b'\n' {
                out.push(' ');
                i += 1;
            }
        } else if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            block_depth = 1;
            out.push_str("  ");
            i += 2;
        } else {
            out.push(b as char);
            i += 1;
        }
    }
    out
}

/// Replace contents inside standard and raw `r#"..."#` string literals with spaces while
/// preserving exact newlines, so defensive denylist strings in `laws/` do not trigger ARCH-006.
pub(super) fn strip_rust_string_literals(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = String::with_capacity(src.len());
    let mut i = 0;
    let mut in_string = false;
    let mut raw_hashes: Option<usize> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(hashes) = raw_hashes {
            if b == b'"' {
                let mut k = 0;
                while k < hashes && i + 1 + k < bytes.len() && bytes[i + 1 + k] == b'#' {
                    k += 1;
                }
                if k == hashes {
                    out.push('"');
                    for _ in 0..hashes {
                        out.push('#');
                    }
                    raw_hashes = None;
                    i += 1 + hashes;
                    continue;
                }
            }
            out.push(if b == b'\n' { '\n' } else { ' ' });
            i += 1;
            continue;
        }

        if in_string {
            if b == b'\\' && i + 1 < bytes.len() {
                out.push(' ');
                out.push(if bytes[i + 1] == b'\n' { '\n' } else { ' ' });
                i += 2;
                continue;
            }
            if b == b'"' {
                in_string = false;
                out.push('"');
                i += 1;
                continue;
            }
            out.push(if b == b'\n' { '\n' } else { ' ' });
            i += 1;
            continue;
        }

        if b == b'r' {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j] == b'#' {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'"' {
                let hashes = j - (i + 1);
                for ch in &bytes[i..=j] {
                    out.push(*ch as char);
                }
                raw_hashes = Some(hashes);
                i = j + 1;
                continue;
            }
        }

        if b == b'"' {
            in_string = true;
            out.push('"');
            i += 1;
        } else {
            out.push(b as char);
            i += 1;
        }
    }
    out
}

/// Tokenize comment- and string-stripped Rust source while preserving 1-based line & col numbers.
pub(super) fn tokenize_rust(src: &str) -> Vec<RsToken> {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut tokens = Vec::new();
    let mut i = 0usize;
    let mut line = 1usize;
    let mut col = 1usize;

    while i < len {
        let b = bytes[i];
        if b == b'\n' {
            line += 1;
            col = 1;
            i += 1;
            continue;
        }
        if b.is_ascii_whitespace() {
            col += 1;
            i += 1;
            continue;
        }
        // Skip char literals (`'{'`, `'\''`, `'\u{7b}'`) while leaving lifetimes (`'a`) intact
        if b == b'\'' {
            if i + 2 < len && bytes[i + 1] == b'\\' {
                let mut j = i + 2;
                if j < len {
                    j += 1;
                }
                while j < len && bytes[j] != b'\'' && bytes[j] != b'\n' && j - i < 16 {
                    j += 1;
                }
                if j < len && bytes[j] == b'\'' {
                    col += (j + 1) - i;
                    i = j + 1;
                    tokens.push(RsToken {
                        kind: RsTokenKind::Other,
                        line,
                        col,
                    });
                    continue;
                }
            } else if i + 2 < len
                && bytes[i + 1] != b'\n'
                && bytes[i + 1] != b'\''
                && bytes[i + 2] == b'\''
            {
                tokens.push(RsToken {
                    kind: RsTokenKind::Other,
                    line,
                    col,
                });
                col += 3;
                i += 3;
                continue;
            }
            tokens.push(RsToken {
                kind: RsTokenKind::Other,
                line,
                col,
            });
            col += 1;
            i += 1;
            continue;
        }
        if b.is_ascii_alphabetic() || b == b'_' {
            let start = i;
            let start_col = col;
            while i < len && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
                col += 1;
            }
            let ident = String::from_utf8_lossy(&bytes[start..i]).to_string();
            tokens.push(RsToken {
                kind: RsTokenKind::Ident(ident),
                line,
                col: start_col,
            });
            continue;
        }
        if b == b'=' && i + 1 < len && bytes[i + 1] == b'>' {
            tokens.push(RsToken {
                kind: RsTokenKind::FatArrow,
                line,
                col,
            });
            i += 2;
            col += 2;
            continue;
        }
        if (b == b'=' || b == b'!' || b == b'<' || b == b'>') && i + 1 < len && bytes[i + 1] == b'='
        {
            tokens.push(RsToken {
                kind: RsTokenKind::Other,
                line,
                col,
            });
            i += 2;
            col += 2;
            continue;
        }
        let kind = match b {
            b'{' => RsTokenKind::LBrace,
            b'}' => RsTokenKind::RBrace,
            b'(' => RsTokenKind::LParen,
            b')' => RsTokenKind::RParen,
            b'[' => RsTokenKind::LBracket,
            b']' => RsTokenKind::RBracket,
            b';' => RsTokenKind::Semi,
            b'=' => RsTokenKind::Eq,
            _ => RsTokenKind::Other,
        };
        tokens.push(RsToken { kind, line, col });
        if b.is_ascii() {
            i += 1;
        } else {
            let ch_len = src[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
            i += ch_len;
        }
        col += 1;
    }

    tokens
}
