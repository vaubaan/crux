//! Source instrumentation for Rust, done once per build.
//!
//!   coverage  every statement of a pure file records that it ran
//!   mutants   every mutation is compiled in, switched on by `crux::cx::m(id)`
//!   budgets   every loop iteration ticks a counter so a mutant cannot hang a run
//!   zones     what a file uses from other files of the crate must respect its zone
//!
//! A pure function from JSON to JSON, built to WebAssembly and run by the verifier.

use proc_macro2::{Delimiter, Span, TokenStream, TokenTree};
use quote::{format_ident, quote, ToTokens};
use serde::{Deserialize, Serialize};
use syn::spanned::Spanned;
use syn::visit::Visit;
use syn::visit_mut::{self, VisitMut};
use syn::{parse_quote, BinOp, Expr, Stmt, UnOp};

#[derive(Deserialize)]
struct Job {
    files: Vec<FileIn>,
    mutate: bool,
    #[serde(default)]
    disabled: Vec<i64>,
}

#[derive(Deserialize)]
struct FileIn {
    path: String,
    zone: String,
    source: String,
}

#[derive(Serialize, Default)]
struct Out {
    files: Vec<FileOut>,
    statements: Vec<StatementSite>,
    mutants: Vec<MutantSite>,
    /// Ambient authority found in simulated files.
    violations: Vec<Violation>,
    /// Uses that cross a zone boundary.
    denied: Vec<String>,
    /// Code outside the container that reaches the logic directly.
    bypass: Vec<String>,
    /// Items a spec file uses from the pure zone. The verifier keeps those of law files.
    pure_uses: Vec<PureUse>,
    errors: Vec<String>,
}

#[derive(Serialize, PartialEq)]
struct PureUse {
    file: String,
    target: String,
    /// The item named after the module path, or "*" for the module itself.
    item: String,
}

#[derive(Serialize)]
struct FileOut {
    path: String,
    source: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StatementSite {
    id: usize,
    file: String,
    line: usize,
    end_line: usize,
}

#[derive(Serialize)]
struct MutantSite {
    id: i64,
    file: String,
    line: usize,
    col: usize,
    op: &'static str,
    before: String,
    change: String,
    statement: i64,
    disabled: bool,
}

#[derive(Serialize)]
struct Violation {
    what: String,
    file: String,
    line: usize,
}

fn may_import(from: &str) -> &'static [&'static str] {
    match from {
        "pure" => &["pure", "spec"],
        "spec" => &["spec", "pure"],
        "sim" => &["sim", "pure", "spec"],
        _ => &[],
    }
}

fn shorten(text: String) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() > 90 {
        format!("{}...", flat.chars().take(87).collect::<String>())
    } else {
        flat
    }
}

// --- instrumentation of one pure file -----------------------------------------------------

struct Pass<'a> {
    file: &'a str,
    mutate: bool,
    disabled: &'a [i64],
    statements: &'a mut Vec<StatementSite>,
    mutants: &'a mut Vec<MutantSite>,
    depth: u32,
    stack: Vec<i64>,
}

impl Pass<'_> {
    fn can_mutate(&self) -> bool {
        self.mutate && self.depth > 0
    }

    /// Registers a mutant and tells whether it should be compiled in.
    fn mutant(&mut self, span: Span, tokens: &dyn ToTokens, op: &'static str, change: String) -> (i64, bool) {
        let id = self.mutants.len() as i64;
        let disabled = self.disabled.contains(&id);
        let before = span.source_text().unwrap_or_else(|| tokens.to_token_stream().to_string());
        self.mutants.push(MutantSite {
            id,
            file: self.file.to_string(),
            line: span.start().line,
            col: span.start().column + 1,
            op,
            before: shorten(before),
            change,
            statement: self.stack.last().copied().unwrap_or(-1),
            disabled,
        });
        (id, !disabled)
    }

    fn function(&mut self, is_const: bool, block: &mut syn::Block) {
        if is_const {
            return;
        }
        self.depth += 1;
        self.visit_block_mut(block);
        self.depth -= 1;
    }

    fn tick(&self, block: &mut syn::Block) {
        if self.depth > 0 {
            block.stmts.insert(0, parse_quote!(::crux::cx::k();));
        }
    }
}

/// A marker the verifier looks for when a mutant does not compile.
fn marker(id: i64) -> TokenStream {
    let name = format_ident!("_CX_{}", id as u64);
    quote!(#[allow(dead_code)] const #name: () = ();)
}

fn contains_let(expr: &Expr) -> bool {
    match expr {
        Expr::Let(_) => true,
        Expr::Binary(node) => contains_let(&node.left) || contains_let(&node.right),
        Expr::Paren(node) => contains_let(&node.expr),
        _ => false,
    }
}

fn removable(stmt: &Stmt) -> bool {
    let Stmt::Expr(expr, Some(_)) = stmt else { return false };
    match expr {
        Expr::Call(_) | Expr::MethodCall(_) => true,
        // A plain `name = value;` may be a deferred initialization: removing it does not compile.
        Expr::Assign(node) => !matches!(&*node.left, Expr::Path(_)),
        Expr::Binary(node) => is_assign_op(&node.op),
        _ => false,
    }
}

fn is_assign_op(op: &BinOp) -> bool {
    matches!(
        op,
        BinOp::AddAssign(_) | BinOp::SubAssign(_) | BinOp::MulAssign(_) | BinOp::DivAssign(_) | BinOp::RemAssign(_) | BinOp::BitXorAssign(_)
            | BinOp::BitAndAssign(_) | BinOp::BitOrAssign(_) | BinOp::ShlAssign(_) | BinOp::ShrAssign(_)
    )
}

/// Replacement operators for a binary operator, with the family each belongs to.
fn variants(op: &BinOp) -> Vec<(TokenStream, &'static str, &'static str, &'static str)> {
    match op {
        BinOp::Lt(_) => vec![(quote!(<=), "<", "<=", "boundary"), (quote!(>=), "<", ">=", "negated")],
        BinOp::Le(_) => vec![(quote!(<), "<=", "<", "boundary"), (quote!(>), "<=", ">", "negated")],
        BinOp::Gt(_) => vec![(quote!(>=), ">", ">=", "boundary"), (quote!(<=), ">", "<=", "negated")],
        BinOp::Ge(_) => vec![(quote!(>), ">=", ">", "boundary"), (quote!(<), ">=", "<", "negated")],
        BinOp::Eq(_) => vec![(quote!(!=), "==", "!=", "negated")],
        BinOp::Ne(_) => vec![(quote!(==), "!=", "==", "negated")],
        BinOp::And(_) => vec![(quote!(||), "&&", "||", "logic")],
        BinOp::Or(_) => vec![(quote!(&&), "||", "&&", "logic")],
        BinOp::Add(_) => vec![(quote!(-), "+", "-", "arithmetic")],
        BinOp::Sub(_) => vec![(quote!(+), "-", "+", "arithmetic")],
        BinOp::Mul(_) => vec![(quote!(/), "*", "/", "arithmetic")],
        BinOp::Div(_) => vec![(quote!(*), "/", "*", "arithmetic")],
        BinOp::Rem(_) => vec![(quote!(*), "%", "*", "arithmetic")],
        _ => Vec::new(),
    }
}

impl VisitMut for Pass<'_> {
    // Places where rewriting is not allowed or would change meaning.
    fn visit_item_const_mut(&mut self, _: &mut syn::ItemConst) {}
    fn visit_item_static_mut(&mut self, _: &mut syn::ItemStatic) {}
    fn visit_impl_item_const_mut(&mut self, _: &mut syn::ImplItemConst) {}
    fn visit_trait_item_const_mut(&mut self, _: &mut syn::TraitItemConst) {}
    fn visit_expr_const_mut(&mut self, _: &mut syn::ExprConst) {}
    fn visit_type_mut(&mut self, _: &mut syn::Type) {}
    fn visit_pat_mut(&mut self, _: &mut syn::Pat) {}
    fn visit_path_mut(&mut self, _: &mut syn::Path) {}
    fn visit_attribute_mut(&mut self, _: &mut syn::Attribute) {}
    fn visit_angle_bracketed_generic_arguments_mut(&mut self, _: &mut syn::AngleBracketedGenericArguments) {}
    fn visit_item_enum_mut(&mut self, _: &mut syn::ItemEnum) {}
    fn visit_expr_repeat_mut(&mut self, node: &mut syn::ExprRepeat) {
        self.visit_expr_mut(&mut node.expr);
    }

    fn visit_item_fn_mut(&mut self, node: &mut syn::ItemFn) {
        self.function(node.sig.constness.is_some(), &mut node.block);
    }
    fn visit_impl_item_fn_mut(&mut self, node: &mut syn::ImplItemFn) {
        self.function(node.sig.constness.is_some(), &mut node.block);
    }
    fn visit_trait_item_fn_mut(&mut self, node: &mut syn::TraitItemFn) {
        if let Some(block) = node.default.as_mut() {
            self.function(node.sig.constness.is_some(), block);
        }
    }
    fn visit_expr_closure_mut(&mut self, node: &mut syn::ExprClosure) {
        self.depth += 1;
        self.visit_expr_mut(&mut node.body);
        self.depth -= 1;
    }

    fn visit_block_mut(&mut self, block: &mut syn::Block) {
        if self.depth == 0 {
            return visit_mut::visit_block_mut(self, block);
        }
        let old = std::mem::take(&mut block.stmts);
        let mut out = Vec::with_capacity(old.len() * 2);
        for mut stmt in old {
            if matches!(stmt, Stmt::Item(_)) {
                self.visit_stmt_mut(&mut stmt);
                out.push(stmt);
                continue;
            }
            let span = stmt.span();
            let sid = self.statements.len();
            self.statements.push(StatementSite { id: sid, file: self.file.to_string(), line: span.start().line, end_line: span.end().line });
            out.push(parse_quote!(::crux::cx::c(#sid);));
            self.stack.push(sid as i64);
            let removal = if removable(&stmt) && self.can_mutate() {
                Some(self.mutant(span, &stmt, "statement-removed", "the statement is removed".into()))
            } else {
                None
            };
            self.visit_stmt_mut(&mut stmt);
            self.stack.pop();
            if let Some((id, true)) = removal {
                let mark = marker(id);
                let id = id as i32;
                stmt = parse_quote!(if !::crux::cx::m(#id) { #mark #stmt });
            }
            out.push(stmt);
        }
        block.stmts = out;
    }

    fn visit_expr_while_mut(&mut self, node: &mut syn::ExprWhile) {
        visit_mut::visit_expr_while_mut(self, node);
        self.tick(&mut node.body);
    }
    fn visit_expr_for_loop_mut(&mut self, node: &mut syn::ExprForLoop) {
        visit_mut::visit_expr_for_loop_mut(self, node);
        self.tick(&mut node.body);
    }
    fn visit_expr_loop_mut(&mut self, node: &mut syn::ExprLoop) {
        visit_mut::visit_expr_loop_mut(self, node);
        self.tick(&mut node.body);
    }

    fn visit_expr_mut(&mut self, expr: &mut Expr) {
        if !self.can_mutate() {
            return visit_mut::visit_expr_mut(self, expr);
        }
        match expr {
            Expr::If(node) => {
                let guard = if contains_let(&node.cond) {
                    None
                } else {
                    let span = node.cond.span();
                    let first = self.mutant(span, &node.cond, "guard", "condition is forced to true".into());
                    let second = self.mutant(span, &node.cond, "guard", "condition is forced to false".into());
                    Some((first.0, first.1 && second.1))
                };
                self.visit_expr_mut(&mut node.cond);
                self.visit_block_mut(&mut node.then_branch);
                if let Some((_, otherwise)) = node.else_branch.as_mut() {
                    self.visit_expr_mut(otherwise);
                }
                if let Some((id, true)) = guard {
                    let id = id as i32;
                    let cond = &node.cond;
                    *node.cond = parse_quote!(::crux::cx::g(#id, #cond));
                }
            }
            Expr::Binary(node) if !variants(&node.op).is_empty() => {
                let span = node.span();
                let plans: Vec<_> = variants(&node.op)
                    .into_iter()
                    .map(|(op, from, to, family)| (self.mutant(span, &*node, family, format!("`{from}` becomes `{to}`")), op))
                    .collect();
                self.visit_expr_mut(&mut node.left);
                self.visit_expr_mut(&mut node.right);
                let (left, right) = (&node.left, &node.right);
                let mut chain = quote!({ #node });
                for ((id, enabled), op) in plans.into_iter().rev() {
                    if enabled {
                        let mark = marker(id);
                        let id = id as i32;
                        chain = quote!({ if ::crux::cx::m(#id) { #mark (#left) #op (#right) } else #chain });
                    }
                }
                *expr = parse_quote!((#chain));
            }
            Expr::Unary(node) if matches!(node.op, UnOp::Not(_)) => {
                let (id, enabled) = self.mutant(node.span(), &*node, "negation-removed", "`!` is dropped".into());
                self.visit_expr_mut(&mut node.expr);
                if enabled {
                    let mark = marker(id);
                    let id = id as i32;
                    let inner = &node.expr;
                    *expr = parse_quote!((if ::crux::cx::m(#id) { #mark (#inner) } else { !(#inner) }));
                }
            }
            Expr::Lit(node) => match &node.lit {
                syn::Lit::Bool(value) => {
                    let (id, enabled) = self.mutant(node.span(), &*node, "boolean-flipped", format!("`{}` becomes `{}`", value.value, !value.value));
                    if enabled {
                        let id = id as i32;
                        *expr = parse_quote!((::crux::cx::m(#id) != #node));
                    }
                }
                syn::Lit::Int(value) => {
                    let digits = value.base10_digits().to_string();
                    let next = digits.parse::<u128>().map(|n| (n + 1).to_string()).unwrap_or_else(|_| format!("{digits} + 1"));
                    let (id, enabled) = self.mutant(node.span(), &*node, "constant", format!("`{digits}` becomes `{next}`"));
                    if enabled {
                        let mark = marker(id);
                        let id = id as i32;
                        *expr = parse_quote!((if ::crux::cx::m(#id) { #mark #node + 1 } else { #node }));
                    }
                }
                _ => {}
            },
            Expr::Macro(node) if node.mac.path.is_ident("vec") && !node.mac.tokens.is_empty() => {
                let (id, enabled) = self.mutant(node.span(), &*node, "list-emptied", "the list becomes empty".into());
                if enabled {
                    let mark = marker(id);
                    let id = id as i32;
                    *expr = parse_quote!((if ::crux::cx::m(#id) { #mark ::std::vec::Vec::new() } else { #node }));
                }
            }
            _ => visit_mut::visit_expr_mut(self, expr),
        }
    }
}

// --- what a simulated file may not contain -------------------------------------------------

fn scan(tokens: TokenStream, file: &str, out: &mut Vec<Violation>) {
    let trees: Vec<TokenTree> = tokens.into_iter().collect();
    let ident = |index: usize| match trees.get(index) {
        Some(TokenTree::Ident(name)) => Some(name.to_string()),
        _ => None,
    };
    let punct = |index: usize, ch: char| matches!(trees.get(index), Some(TokenTree::Punct(p)) if p.as_char() == ch);
    for (index, tree) in trees.iter().enumerate() {
        let mut report = |what: String, span: Span| {
            let line = span.start().line;
            if !out.iter().any(|v| v.what == what && v.line == line) {
                out.push(Violation { what, file: file.to_string(), line });
            }
        };
        match tree {
            TokenTree::Group(group) => {
                if group.delimiter() == Delimiter::Bracket && index > 0 && punct(index - 1, '#') {
                    if let Some(TokenTree::Ident(name)) = group.stream().into_iter().next() {
                        let name = name.to_string();
                        if ["no_mangle", "export_name", "link_section", "link"].contains(&name.as_str()) {
                            report(format!("#[{name}] changes what the module exposes"), group.span());
                        }
                    }
                }
                scan(group.stream(), file, out);
            }
            TokenTree::Ident(name) => {
                let name = name.to_string();
                let span = tree.span();
                let path_follows = punct(index + 1, ':') && punct(index + 2, ':');
                match name.as_str() {
                    "unsafe" => report("unsafe code is not available to simulated code".into(), span),
                    "println" | "eprintln" | "print" | "eprint" | "dbg" if punct(index + 1, '!') => report(format!("{name}!() bypasses masked logging"), span),
                    "SystemTime" | "Instant" => report(format!("{name} reads the wall clock"), span),
                    "rand" | "getrandom" | "fastrand" if path_follows => report(format!("{name} is not seeded"), span),
                    "std" if path_follows => {
                        let why = |module: &str| match module {
                            "fs" => Some("touches the filesystem"),
                            "net" => Some("opens a network connection"),
                            "env" => Some("reads the environment"),
                            "process" => Some("starts a process"),
                            "thread" => Some("schedules work outside the simulation"),
                            _ => None,
                        };
                        let mut modules = Vec::new();
                        if let Some(module) = ident(index + 3) {
                            modules.push(module);
                        } else if let Some(TokenTree::Group(group)) = trees.get(index + 3) {
                            let inner: Vec<TokenTree> = group.stream().into_iter().collect();
                            for (at, item) in inner.iter().enumerate() {
                                let first = at == 0 || matches!(&inner[at - 1], TokenTree::Punct(p) if p.as_char() == ',');
                                if let (true, TokenTree::Ident(module)) = (first, item) {
                                    modules.push(module.to_string());
                                }
                            }
                        }
                        for module in modules {
                            if let Some(reason) = why(&module) {
                                report(format!("std::{module} {reason}"), span);
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
}

// --- zone boundaries inside the crate --------------------------------------------------------

struct Uses {
    paths: Vec<Vec<String>>,
}

impl Uses {
    fn tree(&mut self, prefix: &[String], tree: &syn::UseTree) {
        match tree {
            syn::UseTree::Path(node) => {
                let mut next = prefix.to_vec();
                next.push(node.ident.to_string());
                self.tree(&next, &node.tree);
            }
            syn::UseTree::Name(node) => {
                let mut next = prefix.to_vec();
                next.push(node.ident.to_string());
                self.paths.push(next);
            }
            syn::UseTree::Rename(node) => {
                let mut next = prefix.to_vec();
                next.push(node.ident.to_string());
                self.paths.push(next);
            }
            syn::UseTree::Glob(_) => self.paths.push(prefix.to_vec()),
            syn::UseTree::Group(node) => node.items.iter().for_each(|item| self.tree(prefix, item)),
        }
    }
}

impl<'ast> Visit<'ast> for Uses {
    fn visit_item_use(&mut self, node: &'ast syn::ItemUse) {
        self.tree(&[], &node.tree);
    }
    fn visit_path(&mut self, node: &'ast syn::Path) {
        self.paths.push(node.segments.iter().map(|segment| segment.ident.to_string()).collect());
        syn::visit::visit_path(self, node);
    }
}

/// `src/actions/reserve.rs` -> ["actions", "reserve"]; `src/clouds/mod.rs` -> ["clouds"]; `src/lib.rs` -> [].
fn module_of(path: &str) -> Option<Vec<String>> {
    let inner = path.strip_prefix("src/")?.strip_suffix(".rs")?;
    let mut parts: Vec<String> = inner.split('/').map(str::to_string).collect();
    if matches!(parts.last().map(String::as_str), Some("mod" | "lib" | "main")) {
        parts.pop();
    }
    Some(parts)
}

fn file_of<'a>(module: &[String], files: &'a [FileIn]) -> Option<&'a FileIn> {
    if module.is_empty() {
        return None;
    }
    let base = format!("src/{}", module.join("/"));
    files.iter().find(|file| file.path == format!("{base}.rs") || file.path == format!("{base}/mod.rs"))
}

fn check_uses(file: &FileIn, parsed: &syn::File, files: &[FileIn], out: &mut Out) {
    let outside = may_import(&file.zone).is_empty();
    let Some(here) = module_of(&file.path) else { return };
    let mut uses = Uses { paths: Vec::new() };
    uses.visit_file(parsed);
    for path in uses.paths {
        let mut base: Vec<String>;
        let mut rest = &path[..];
        match path.first().map(String::as_str) {
            Some("crate") => {
                base = Vec::new();
                rest = &rest[1..];
            }
            Some("self") => {
                base = here.clone();
                rest = &rest[1..];
            }
            Some("super") => {
                base = here.clone();
                while rest.first().map(String::as_str) == Some("super") {
                    base.pop();
                    rest = &rest[1..];
                }
            }
            _ => continue,
        }
        base.extend(rest.iter().cloned());
        // The longest prefix that names a file is the module this path reaches into.
        let target = (1..=base.len()).rev().find_map(|size| file_of(&base[..size], files).map(|found| (size, found)));
        let Some((size, target)) = target else { continue };
        if target.path == file.path {
            continue;
        }
        if file.zone == "spec" && target.zone == "pure" {
            let item = base.get(size).cloned().unwrap_or_else(|| "*".to_string());
            let used = PureUse { file: file.path.clone(), target: target.path.clone(), item };
            if !out.pure_uses.contains(&used) {
                out.pure_uses.push(used);
            }
        }
        let (denied, bypass) = (&mut out.denied, &mut out.bypass);
        if outside {
            if target.zone == "pure" || target.zone == "sim" {
                let message = format!("{} uses {} ({})", file.path, target.path, target.zone);
                if !bypass.contains(&message) {
                    bypass.push(message);
                }
            }
            continue;
        }
        if !may_import(&file.zone).contains(&target.zone.as_str()) {
            let message = format!(
                "crux: import denied — {} uses \"{}\": a \"{}\" file may not use a \"{}\" file",
                file.path,
                path.join("::"),
                file.zone,
                target.zone
            );
            if !denied.contains(&message) {
                denied.push(message);
            }
        }
    }
}

pub fn run(job: &str) -> String {
    let job: Job = match serde_json::from_str(job) {
        Ok(job) => job,
        Err(error) => return serde_json::json!({ "errors": [format!("unreadable job: {error}")] }).to_string(),
    };
    let mut out = Out::default();
    let mut files: Vec<&FileIn> = job.files.iter().collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    for file in files {
        let simulated = !may_import(&file.zone).is_empty();
        if !simulated {
            if let Ok(parsed) = syn::parse_file(&file.source) {
                check_uses(file, &parsed, &job.files, &mut out);
            }
            out.files.push(FileOut { path: file.path.clone(), source: file.source.clone() });
            continue;
        }
        let mut parsed = match syn::parse_file(&file.source) {
            Ok(parsed) => parsed,
            Err(error) => {
                out.errors.push(format!("{}:{}: {}", file.path, error.span().start().line, error));
                out.files.push(FileOut { path: file.path.clone(), source: file.source.clone() });
                continue;
            }
        };
        if let Ok(tokens) = file.source.parse::<TokenStream>() {
            scan(tokens, &file.path, &mut out.violations);
        }
        check_uses(file, &parsed, &job.files, &mut out);
        if file.zone == "pure" {
            let mut pass = Pass {
                file: &file.path,
                mutate: job.mutate,
                disabled: &job.disabled,
                statements: &mut out.statements,
                mutants: &mut out.mutants,
                depth: 0,
                stack: Vec::new(),
            };
            pass.visit_file_mut(&mut parsed);
            out.files.push(FileOut { path: file.path.clone(), source: parsed.to_token_stream().to_string() });
        } else {
            out.files.push(FileOut { path: file.path.clone(), source: file.source.clone() });
        }
    }
    serde_json::to_string(&out).unwrap_or_else(|error| format!("{{\"errors\":[\"{error}\"]}}"))
}

// --- WebAssembly glue ------------------------------------------------------------------------

static mut RESPONSE: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn crux_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1));
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

#[no_mangle]
pub extern "C" fn crux_instrument(pointer: *mut u8, len: usize) -> u64 {
    let request = unsafe { Vec::from_raw_parts(pointer, len, len.max(1)) };
    let reply = run(std::str::from_utf8(&request).unwrap_or(""));
    #[allow(static_mut_refs)]
    unsafe {
        RESPONSE = reply.into_bytes();
        ((RESPONSE.as_ptr() as u64) << 32) | RESPONSE.len() as u64
    }
}

#[cfg(test)]
mod tests {
    use super::run;

    fn job(zone: &str, source: &str) -> serde_json::Value {
        let job = serde_json::json!({ "mutate": true, "files": [
            { "path": "src/actions/a.rs", "zone": zone, "source": source },
            { "path": "src/sim.rs", "zone": "sim", "source": "pub fn x() {}" },
        ] });
        serde_json::from_str(&run(&job.to_string())).unwrap()
    }

    #[test]
    fn mutates_and_covers_inside_functions_only() {
        let out = job("pure", "const LIMIT: u32 = 3;\npub fn f(a: u32, v: &mut Vec<u32>) -> bool {\n    v.push(a + 1);\n    if a < LIMIT && !v.is_empty() { return true; }\n    false\n}\n");
        let families: Vec<&str> = out["mutants"].as_array().unwrap().iter().map(|m| m["op"].as_str().unwrap()).collect();
        for family in ["statement-removed", "arithmetic", "constant", "guard", "logic", "boundary", "negated", "negation-removed", "boolean-flipped"] {
            assert!(families.contains(&family), "missing {family} in {families:?}");
        }
        assert_eq!(out["statements"].as_array().unwrap().len(), 4);
        let source = out["files"][0]["source"].as_str().unwrap();
        assert!(source.contains("const LIMIT : u32 = 3 ;"), "constants are left alone: {source}");
        syn::parse_file(source).expect("instrumented code parses");
    }

    #[test]
    fn reports_ambient_authority_and_zone_crossings() {
        let out = job("pure", "use crate::sim::x;\npub fn f() { let _ = std::fs::read(\"a\"); println!(\"x\"); unsafe { } let _ = std::time::SystemTime::now(); }");
        let what: Vec<&str> = out["violations"].as_array().unwrap().iter().map(|v| v["what"].as_str().unwrap()).collect();
        assert!(what.iter().any(|w| w.contains("std::fs")), "{what:?}");
        assert!(what.iter().any(|w| w.contains("println")), "{what:?}");
        assert!(what.iter().any(|w| w.contains("unsafe")), "{what:?}");
        assert!(what.iter().any(|w| w.contains("SystemTime")), "{what:?}");
        assert!(out["denied"][0].as_str().unwrap().contains("a \"pure\" file may not use a \"sim\" file"));
    }
}
