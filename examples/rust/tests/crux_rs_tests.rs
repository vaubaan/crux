use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use crux_rs::dst_engine::{
    compute_behavioral_diff, elicit_ambiguous_scenarios, run_dst_verification, FaultMode,
    SimulatableSystem,
};
use crux_rs::linter::{run_rust_arch_lint, run_rust_arch_lint_with_options, LintOptions};
use crux_rs::types::{
    ConsentFlags, DataClassification, ExecutionContext, LawDefinition, LawKind, Principal, Role,
    RuntimeEnv,
};
use ticket_box::harness::{init_world, TicketBoxSystem};
use ticket_box::platform::telemetry::redact_payload;
use ticket_box::surface::mcp_handler::{handle_mcp_command, render_status_fallback, widget_uri};
use ticket_box::syncs::ticket_syncs::TicketVariant;

#[test]
fn gate_1a_rust_linter_passes_on_reference_crate() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let report = run_rust_arch_lint(manifest_dir);
    assert!(
        report.passed,
        "Expected 0 lint diagnostics, got: {:?}",
        report.diagnostics
    );
    assert!(report.files_checked >= 15);
}

#[test]
fn gate_1a_rust_linter_catches_all_8_rules() {
    let tmp = std::env::temp_dir().join(format!("crux-rs-neg-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let write = |rel: &str, content: &str| {
        let p = tmp.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    };

    write(
        "src/syncs/bad.rs",
        r#"
use crate::platform::secrets;
pub fn bad() {
    let k = std::env::var("SUPABASE_SERVICE_ROLE_KEY").unwrap();
    println!("{} {:?}", k, std::time::SystemTime::now());
    let _ = std::fs::read_to_string("/etc/passwd");
}
"#,
    );
    write("src/clouds/broken/contract.rs", "pub struct Broken;\n");
    write(
        "src/surface/widgets/bad_widget.rs",
        "use crate::laws::ticket_laws;\npub const BAD: &str = \"x\";\n",
    );

    let report = run_rust_arch_lint(&tmp);
    let _ = fs::remove_dir_all(&tmp);
    assert!(!report.passed);
    let rules: BTreeSet<&str> = report.diagnostics.iter().map(|d| d.rule.as_str()).collect();
    for expected in [
        "ARCH-001", "ARCH-002", "ARCH-003", "ARCH-004", "ARCH-005", "ARCH-006", "ARCH-007",
        "ARCH-008",
    ] {
        assert!(
            rules.contains(expected),
            "Missing {expected}, got {rules:?}"
        );
    }
}

#[test]
fn regression_fix1_fail_closed_and_src_dir_exclude() {
    let tmp = std::env::temp_dir().join(format!("crux-rs-empty-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).unwrap();

    let empty_rep = run_rust_arch_lint(&tmp);
    assert!(!empty_rep.passed);
    assert_eq!(empty_rep.files_checked, 0);
    assert!(empty_rep.diagnostics.iter().any(|d| d.rule == "ARCH-000"));

    let write = |rel: &str, content: &str| {
        let p = tmp.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    };
    write(
        "src/legacy/old.rs",
        "pub fn old() { println!(\"leak\"); }\n",
    );
    write(
        "src/crux/platform/secrets.rs",
        "pub fn k() -> String { std::env::var(\"STRIPE_KEY\").unwrap_or_default() }\n",
    );
    write(
        "src/crux/syncs/bad.rs",
        "pub fn bad() { let _ = std::time::SystemTime::now(); }\n",
    );

    let bad_rep = run_rust_arch_lint_with_options(
        &tmp,
        &LintOptions {
            src_dir: "src/crux".to_string(),
            excludes: vec![],
            allow_cli_main: false,
        },
    );
    assert!(!bad_rep.passed);
    let rules: BTreeSet<&str> = bad_rep
        .diagnostics
        .iter()
        .map(|d| d.rule.as_str())
        .collect();
    assert!(rules.contains("ARCH-003"));
    assert!(!rules.contains("ARCH-001"));

    let clean_rep = run_rust_arch_lint_with_options(
        &tmp,
        &LintOptions {
            src_dir: "src/crux".to_string(),
            excludes: vec!["bad.rs".to_string()],
            allow_cli_main: false,
        },
    );
    let _ = fs::remove_dir_all(&tmp);
    assert!(
        clean_rep.passed,
        "Unexpected diagnostics: {:?}",
        clean_rep.diagnostics
    );
    assert_eq!(clean_rep.files_checked, 1);
}

#[test]
fn regression_fix2_and_fix4_surface_println_and_service_role_isolation() {
    let tmp = std::env::temp_dir().join(format!("crux-rs-sec-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let write = |rel: &str, content: &str| {
        let p = tmp.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    };

    write(
        "src/platform/telemetry.rs",
        "pub fn emit(msg: &str) { println!(\"{msg}\"); }\n",
    );
    write(
        "src/surface/http/handler.rs",
        "pub fn handle(email: &str) { println!(\"leak: {email}\"); }\n",
    );
    write(
        "src/surface/http/reconciler_status.rs",
        "pub const LEAK: &str = \"SUPABASE_SERVICE_ROLE_KEY\";\n",
    );
    write(
        "src/workers/reconciler.rs",
        "pub fn run(service_role_key: &str) -> usize { service_role_key.len() }\n",
    );
    write(
        "src/laws/secrets.rs",
        "pub const FORBIDDEN: &[&str] = &[\"SERVICE_ROLE\", \"serviceRoleKey\"];\n",
    );

    let rep = run_rust_arch_lint(&tmp);
    let _ = fs::remove_dir_all(&tmp);
    assert!(!rep.passed);

    let arch002_files: Vec<&str> = rep
        .diagnostics
        .iter()
        .filter(|d| d.rule == "ARCH-002")
        .map(|d| d.file.as_str())
        .collect();
    assert_eq!(arch002_files, vec!["src/surface/http/handler.rs"]);

    let arch006_files: Vec<&str> = rep
        .diagnostics
        .iter()
        .filter(|d| d.rule == "ARCH-006")
        .map(|d| d.file.as_str())
        .collect();
    assert_eq!(arch006_files, vec!["src/surface/http/reconciler_status.rs"]);
}

#[test]
fn regression_fix5_domain_agnostic_elicitation() {
    struct MiniAudioWorld {
        connected: bool,
        output: &'static str,
    }
    struct MiniAudioSystem;

    static AUDIO_LAWS: &[LawDefinition<MiniAudioWorld>] = &[LawDefinition {
        name: "no_dangling_usb",
        kind: LawKind::Safety,
        description: "Output never usb when disconnected",
        check: |w| {
            if !w.connected && w.output == "usb" {
                Err("dangling usb".to_string())
            } else {
                Ok(())
            }
        },
    }];

    impl SimulatableSystem for MiniAudioSystem {
        type World = MiniAudioWorld;
        type Action = &'static str;

        fn name(&self) -> &str {
            "rs-audio-mini"
        }
        fn init_world(&self) -> Self::World {
            MiniAudioWorld {
                connected: true,
                output: "builtin",
            }
        }
        fn generate_actions(&self, _world: &Self::World) -> Vec<Self::Action> {
            vec!["route_usb", "usb_disconnect"]
        }
        fn describe_action(&self, action: &Self::Action) -> String {
            (*action).to_string()
        }
        fn step(
            &self,
            world: &mut Self::World,
            action: &Self::Action,
            _fault: FaultMode,
        ) -> (String, Option<String>) {
            if *action == "usb_disconnect" {
                world.connected = false;
                world.output = "builtin";
                return ("fallback:builtin".to_string(), None);
            }
            if !world.connected {
                return ("denied:no_usb".to_string(), None);
            }
            world.output = "usb";
            ("applied:usb".to_string(), None)
        }
        fn reconcile(&self, _world: &mut Self::World, _max_ticks: usize) -> usize {
            0
        }
        fn is_settled(&self, _world: &Self::World) -> bool {
            true
        }
        fn fingerprint(&self, world: &Self::World) -> String {
            format!("{}:{}", world.connected, world.output)
        }
        fn observable_summary(&self, world: &Self::World) -> String {
            format!("connected={},output={}", world.connected, world.output)
        }
        fn laws(&self) -> &[LawDefinition<Self::World>] {
            AUDIO_LAWS
        }
    }

    let scens = elicit_ambiguous_scenarios(&MiniAudioSystem, 3, 40);
    assert!(!scens.is_empty());
    assert!(scens
        .iter()
        .any(|s| s.signature.contains("usb_disconnect") || s.signature.contains("route_usb")));
}

#[test]
fn gate_2_rust_dst_clean_100_percent_and_buggy_variants_caught() {
    let clean = TicketBoxSystem::new(TicketVariant::Clean, "ticket-box (clean)");
    let rep = run_dst_verification(&clean, 150, 18, 0.35);
    assert!(rep.passed, "Clean DST failed: {:?}", rep.first_failure);
    assert_eq!(rep.chaos_survival_rate, 100.0);
    assert!(rep.faults_injected > 30);

    let oversell =
        TicketBoxSystem::new(TicketVariant::BuggyOversell, "ticket-box (buggy_oversell)");
    let orep = run_dst_verification(&oversell, 150, 18, 0.35);
    assert!(!orep.passed);
    assert_eq!(orep.first_failure.unwrap().law_name, "law_no_overselling");

    let leak = TicketBoxSystem::new(TicketVariant::BuggyLeak, "ticket-box (buggy_leak)");
    let lrep = run_dst_verification(&leak, 150, 18, 0.35);
    assert!(!lrep.passed);
    assert_eq!(
        lrep.first_failure.unwrap().law_name,
        "law_zero_pii_or_secret_leak"
    );
}

#[test]
fn gate_3_rust_behavioral_diff_and_elicitation() {
    let clean = TicketBoxSystem::new(TicketVariant::Clean, "main");
    let refactored = TicketBoxSystem::new(TicketVariant::Refactored, "pr-refactored");
    let buggy = TicketBoxSystem::new(TicketVariant::BuggyOversell, "pr-buggy");

    let d_ref = compute_behavioral_diff(&clean, &refactored, 3, 60);
    assert!(d_ref.is_empty);
    assert!(d_ref.auto_merge_refactor_allowed);
    assert!(d_ref.base_edges_count > 10);

    let d_bug = compute_behavioral_diff(&clean, &buggy, 3, 60);
    assert!(!d_bug.is_empty);
    assert!(!d_bug.auto_merge_refactor_allowed);

    let scens = elicit_ambiguous_scenarios(&clean, 3, 60);
    assert!(!scens.is_empty());
}

#[test]
fn pii_redaction_and_mcp_surface_dispatch() {
    let mut payload = BTreeMap::new();
    payload.insert("ticketId".to_string(), "t1".to_string());
    payload.insert("buyerEmail".to_string(), "alice@example.com".to_string());
    payload.insert("webhookSecret".to_string(), "whsec_live_secret".to_string());
    payload.insert("unknown".to_string(), "extra".to_string());

    let schema = [
        ("ticketId", DataClassification::Public),
        ("buyerEmail", DataClassification::Pii),
        ("webhookSecret", DataClassification::Secret),
    ];
    let red = redact_payload(&payload, &schema);
    assert_eq!(red["ticketId"], "t1");
    assert_eq!(red["webhookSecret"], "[REDACTED_SECRET]");
    assert!(red["buyerEmail"].starts_with("[REDACTED_PII"));
    assert!(red["unknown"].starts_with("[REDACTED_PII"));

    assert_eq!(widget_uri(), "ui://ticket-box/status");
    let ctx = ExecutionContext {
        trace_id: "t_mcp".to_string(),
        causation_id: "c_mcp".to_string(),
        principal: Principal::User {
            user_id: "u1".to_string(),
            org_id: "orgA".to_string(),
            role: Role::Owner,
        },
        org_id: "orgA".to_string(),
        consent_flags: ConsentFlags {
            analytics: true,
            marketing: false,
        },
        env: RuntimeEnv::Dst,
    };
    let req = BTreeMap::from([
        ("ticketId".to_string(), "t1".to_string()),
        ("buyerId".to_string(), "buyer_1".to_string()),
        ("buyerEmail".to_string(), "alice@example.com".to_string()),
        ("orgId".to_string(), "orgA".to_string()),
    ]);
    let res = handle_mcp_command(&ctx, "ticket.reserve", "orgA", &req, init_world());
    assert_eq!(res.status, "applied");
    assert!(render_status_fallback(&res.next_state).contains("1/2 seats held"));
}

#[test]
fn v21_canonical_debug_fingerprint_catches_hidden_field_and_normalizes_neg_zero() {
    use crux_rs::{canonical_debug_fingerprint, CanonicalFingerprint};

    #[allow(dead_code)]
    #[derive(Debug)]
    struct MixerWorld {
        active: bool,
        fader_db: f32,
        pan: f64,
        note: String,
        channels: BTreeMap<String, i32>,
        tags: BTreeSet<String>,
    }

    let w_neg_zero = MixerWorld {
        active: true,
        fader_db: -0.0_f32,
        pan: -0.0_f64,
        note: "keep -0.0 inside string".to_string(),
        channels: BTreeMap::from([("ch2".to_string(), 2), ("ch1".to_string(), 1)]),
        tags: BTreeSet::from(["b".to_string(), "a".to_string()]),
    };
    let w_pos_zero = MixerWorld {
        active: true,
        fader_db: 0.0_f32,
        pan: 0.0_f64,
        note: "keep -0.0 inside string".to_string(),
        channels: BTreeMap::from([("ch1".to_string(), 1), ("ch2".to_string(), 2)]),
        tags: BTreeSet::from(["a".to_string(), "b".to_string()]),
    };

    assert_eq!(
        canonical_debug_fingerprint(&w_neg_zero),
        w_pos_zero.canonical_fingerprint()
    );
    assert!(canonical_debug_fingerprint(&w_neg_zero).contains("keep -0.0 inside string"));
    assert_ne!(
        canonical_debug_fingerprint(&-0.05_f32),
        canonical_debug_fingerprint(&0.05_f32)
    );

    let w_mutated = MixerWorld {
        fader_db: -6.5_f32,
        ..w_pos_zero
    };
    assert_ne!(
        canonical_debug_fingerprint(&w_neg_zero),
        canonical_debug_fingerprint(&w_mutated)
    );
}

#[test]
fn v21_adversarial_pack_and_coverage_audit() {
    use crux_rs::{
        adversarial_principals, audit_adversarial_coverage, ADVERSARIAL_F32_VALUES,
        ADVERSARIAL_FAULTS, ADVERSARIAL_INDICES,
    };

    assert_eq!(ADVERSARIAL_F32_VALUES.len(), 6);
    assert!(ADVERSARIAL_F32_VALUES[0].is_nan());
    assert_eq!(ADVERSARIAL_INDICES, &[0, usize::MAX / 2 + 1, usize::MAX]);
    assert_eq!(
        ADVERSARIAL_FAULTS,
        &[
            FaultMode::DuplicateWebhook,
            FaultMode::AmbiguousTimeoutSucceeded,
            FaultMode::AmbiguousTimeoutFailed,
        ]
    );

    let happy_owner = Principal::User {
        user_id: "u1".to_string(),
        org_id: "orgA".to_string(),
        role: Role::Owner,
    };
    let fail_rep = audit_adversarial_coverage(std::slice::from_ref(&happy_owner), "orgA");
    assert!(!fail_rep.passed);
    assert_eq!(fail_rep.score, 0.0);
    assert_eq!(fail_rep.missing.len(), 4);

    let adv = adversarial_principals("orgA");
    let mut all_principals = vec![happy_owner];
    all_principals.extend(adv.all());

    let pass_rep = audit_adversarial_coverage(&all_principals, "orgA");
    assert!(pass_rep.passed);
    assert_eq!(pass_rep.score, 100.0);

    // Verify bundled ticket-box harness achieves 4/4 adversarial coverage
    let tb_sys = TicketBoxSystem::new(TicketVariant::Clean, "ticket-box");
    let tb_principals: Vec<_> = tb_sys
        .generate_actions(&tb_sys.init_world())
        .into_iter()
        .map(|a| a.principal)
        .collect();
    let tb_cov = audit_adversarial_coverage(&tb_principals, "orgA");
    assert!(tb_cov.passed, "Missing categories: {:?}", tb_cov.missing);
    assert_eq!(tb_cov.score, 100.0);
}

#[test]
fn arch009_human_surface_readability_gate() {
    let tmp = std::env::temp_dir().join(format!("crux-arch009-rs-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let write = |rel: &str, content: &str| {
        let p = tmp.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    };

    let mut long_body = String::from("pub fn check_too_long() -> Result<(), String> {\n");
    for i in 0..21 {
        long_body.push_str(&format!("    let _v{i} = {i};\n"));
    }
    long_body.push_str("    Ok(())\n}\n");
    write("src/laws/too_long.rs", &long_body);

    write(
        "src/laws/too_deep.rs",
        r#"
pub fn check_too_deep(items: &[(bool, bool)]) -> Result<(), String> {
    for (active, ok) in items {
        if *active {
            if !*ok {
                return Err("deep violation".to_string());
            }
        }
    }
    Ok(())
}
"#,
    );
    write(
        "src/laws/magic_regex.rs",
        r#"
pub fn check_regex(input: &str) -> Result<(), String> {
    let _rx = Regex::new(r"sk_live_[0-9]+");
    if input.is_empty() {
        return Err("empty".to_string());
    }
    Ok(())
}
"#,
    );

    let mut domain_code = String::from("pub fn parse_domain(items: &[(bool, bool)]) -> usize {\n");
    for i in 0..21 {
        domain_code.push_str(&format!("    let _v{i} = {i};\n"));
    }
    domain_code.push_str(concat!(
        "    let _rx = Regex::new(\"ok\");\n",
        "    for (a, b) in items {\n",
        "        if *a {\n",
        "            if *b {\n",
        "                return 1;\n",
        "            }\n",
        "        }\n",
        "    }\n",
        "    0\n",
        "}\n",
    ));
    write("src/domain/helper.rs", &domain_code);

    let rep = run_rust_arch_lint(&tmp);
    let _ = fs::remove_dir_all(&tmp);
    assert!(!rep.passed);

    let arch009: Vec<_> = rep
        .diagnostics
        .iter()
        .filter(|d| d.rule == "ARCH-009")
        .collect();
    assert!(arch009
        .iter()
        .any(|d| d.file == "src/laws/too_long.rs" && d.message.contains("max 20")));
    assert!(arch009
        .iter()
        .any(|d| d.file == "src/laws/too_deep.rs" && d.message.contains("depth 3")));
    assert!(arch009.iter().any(|d| d.file == "src/laws/magic_regex.rs"));
    assert!(!arch009.iter().any(|d| d.file == "src/domain/helper.rs"));
}

#[test]
fn v30_crux_app_4_stage_dispatch_and_policy_matrix() {
    use std::cell::Cell;
    use std::rc::Rc;

    use crux_rs::adversarial::adversarial_principals;
    use crux_rs::runtime::{CloudSpec, CruxApp, PolicySpec, SyncSpec, SyncStepResult, WidgetSpec};
    use crux_rs::types::{Effect, PolicyDecision, PolicyEffect};
    use ticket_box::app::build_app;

    let sync_calls = Rc::new(Cell::new(0usize));
    let sync_calls_clone = Rc::clone(&sync_calls);

    let unit_app: CruxApp<usize> = CruxApp::new(
        "rs-runtime-unit",
        "orgA",
        vec![CloudSpec {
            name: "notifications",
            label: "Notifications",
            fields: vec![
                ("ticketId", DataClassification::Public),
                ("buyerEmail", DataClassification::Pii),
                ("webhookSecret", DataClassification::Secret),
            ],
            operations: vec!["trackEvent"],
        }],
        PolicySpec {
            actions: vec!["ticket.refund"],
            evaluate: Box::new(|p, _action, target_org| match p {
                Principal::User { org_id, role, .. }
                    if org_id == target_org && *role == Role::Owner =>
                {
                    PolicyDecision {
                        effect: PolicyEffect::Permit,
                        reason: "owner_ok".to_string(),
                    }
                }
                _ => PolicyDecision {
                    effect: PolicyEffect::Forbid,
                    reason: "denied_by_policy".to_string(),
                },
            }),
        },
        vec![SyncSpec {
            action: "ticket.refund",
            description: "Refund ticket",
            run: Box::new(move |state, payload, _ctx| {
                sync_calls_clone.set(sync_calls_clone.get() + 1);
                let mut sink_payload = BTreeMap::new();
                sink_payload.insert(
                    "ticketId".to_string(),
                    payload.get("ticketId").cloned().unwrap_or_default(),
                );
                sink_payload.insert("buyerEmail".to_string(), "alice@example.com".to_string());
                sink_payload.insert("webhookSecret".to_string(), "whsec_secret".to_string());
                sink_payload.insert("undeclared".to_string(), "raw_leak".to_string());
                SyncStepResult {
                    status: "applied",
                    reason: "refunded".to_string(),
                    next_state: state + 1,
                    effects: vec![Effect::Sink {
                        cloud: "notifications".to_string(),
                        event: "ticket.refunded".to_string(),
                        payload: sink_payload,
                        requires_consent: true,
                    }],
                    telemetry: Vec::new(),
                }
            }),
        }],
        Vec::new(),
        vec![WidgetSpec {
            uri: "ui://test",
            title: "Test",
            allowed_domains: Vec::new(),
            has_text_fallback: true,
            render_text_fallback: Box::new(|s| format!("fallback:{s}")),
        }],
    );

    let payload = BTreeMap::from([
        ("ticketId".to_string(), "t1".to_string()),
        ("buyerEmail".to_string(), "alice@example.com".to_string()),
        ("webhookSecret".to_string(), "whsec_secret".to_string()),
    ]);

    let adv = adversarial_principals("orgA");
    let bad_ctx = ExecutionContext {
        trace_id: "t1".to_string(),
        causation_id: "c1".to_string(),
        principal: adv.unapproved_agent,
        org_id: "orgA".to_string(),
        consent_flags: ConsentFlags::default(),
        env: RuntimeEnv::Dst,
    };
    let denied = unit_app.dispatch(&bad_ctx, "ticket.refund", "orgA", &payload, 0);
    assert_eq!(denied.status, "denied");
    assert_eq!(sync_calls.get(), 0);
    assert_eq!(
        denied.redacted_telemetry[0]["webhookSecret"],
        "[REDACTED_SECRET]"
    );
    assert_eq!(
        denied.redacted_telemetry[0]["buyerEmail"],
        "[REDACTED_PII:17ch]"
    );

    let ok_ctx = ExecutionContext {
        trace_id: "t2".to_string(),
        causation_id: "c2".to_string(),
        principal: Principal::User {
            user_id: "u1".to_string(),
            org_id: "orgA".to_string(),
            role: Role::Owner,
        },
        org_id: "orgA".to_string(),
        consent_flags: ConsentFlags {
            analytics: true,
            marketing: false,
        },
        env: RuntimeEnv::Dst,
    };
    let applied = unit_app.dispatch(&ok_ctx, "ticket.refund", "orgA", &payload, 0);
    assert_eq!(applied.status, "applied");
    assert_eq!(sync_calls.get(), 1);
    assert_eq!(applied.redacted_telemetry[1]["ticketId"], "t1");
    assert_eq!(
        applied.redacted_telemetry[1]["webhookSecret"],
        "[REDACTED_SECRET]"
    );
    assert_eq!(
        applied.redacted_telemetry[1]["buyerEmail"],
        "[REDACTED_PII:17ch]"
    );
    assert_eq!(
        applied.redacted_telemetry[1]["undeclared"],
        "[REDACTED_PII:8ch]"
    );

    // Policy matrix evaluation on bundled ticket-box app
    let rs_app = build_app();
    let matrix = rs_app.evaluate_policy_matrix("orgA");
    assert_eq!(matrix.rows.len(), 4);
    assert_eq!(matrix.actors.len(), 11);

    let cell = |action: &str, actor: &str| {
        matrix
            .rows
            .iter()
            .find(|r| r.action == action)
            .unwrap()
            .cells
            .iter()
            .find(|c| c.actor_id == actor)
            .unwrap()
            .effect
            .clone()
    };
    assert_eq!(cell("ticket.refund", "owner"), PolicyEffect::Permit);
    assert_eq!(cell("ticket.refund", "approvedAgent"), PolicyEffect::Permit);
    assert_eq!(
        cell("ticket.refund", "unapprovedAgent"),
        PolicyEffect::Forbid
    );
    assert_eq!(
        cell("ticket.refund", "blankTokenAgent"),
        PolicyEffect::Forbid
    );
    assert_eq!(
        cell("ticket.refund", "crossTenantAttacker"),
        PolicyEffect::Forbid
    );
    assert_eq!(
        cell("ticket.refund", "readOnlyViewer"),
        PolicyEffect::Forbid
    );
    assert_eq!(
        cell("webhook.payment", "verifiedWebhook"),
        PolicyEffect::Permit
    );
    assert_eq!(cell("webhook.payment", "owner"), PolicyEffect::Forbid);
    assert_eq!(cell("gdpr.anonymize", "owner"), PolicyEffect::Permit);
    assert_eq!(cell("gdpr.anonymize", "system"), PolicyEffect::Permit);
    assert_eq!(
        cell("gdpr.anonymize", "approvedAgent"),
        PolicyEffect::Forbid
    );
}

#[test]
fn v30_arch010_container_boundary_gate() {
    let tmp = std::env::temp_dir().join(format!("crux-arch010-rs-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let write = |rel: &str, content: &str| {
        let p = tmp.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    };

    write(
        "src/surface/http/bad_sync.rs",
        "use crate::syncs::ticket_syncs::build_ticket_syncs;\npub fn bad() {}\n",
    );
    write(
        "src/surface/http/bad_adapter.rs",
        "use crate::clouds::payments::adapter::create_charge_adapter;\npub fn bad() {}\n",
    );
    write(
        "src/surface/http/good.rs",
        concat!(
            "use crate::app::build_app;\n",
            "use crate::clouds::payments::contract::ChargeStatus;\n",
            "pub fn ok(_s: ChargeStatus) { let _ = build_app(); }\n",
        ),
    );

    let rep = run_rust_arch_lint(&tmp);
    let _ = fs::remove_dir_all(&tmp);
    assert!(!rep.passed);

    let mut files: Vec<&str> = rep
        .diagnostics
        .iter()
        .filter(|d| d.rule == "ARCH-010")
        .map(|d| d.file.as_str())
        .collect();
    files.sort();
    assert_eq!(
        files,
        vec![
            "src/surface/http/bad_adapter.rs",
            "src/surface/http/bad_sync.rs"
        ]
    );
    assert!(!rep
        .diagnostics
        .iter()
        .any(|d| d.file == "src/surface/http/good.rs"));
}

#[test]
fn v30_arch011_thin_composition_root_gate() {
    let run_case = |suffix: &str, content: &str| {
        let tmp =
            std::env::temp_dir().join(format!("crux-arch011-rs-{}-{suffix}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let p = tmp.join("src/app.rs");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, content).unwrap();
        let rep = run_rust_arch_lint(&tmp);
        let _ = fs::remove_dir_all(&tmp);
        rep
    };

    let mut long_src = String::new();
    for i in 0..121 {
        long_src.push_str(&format!("pub const C_{i}: usize = {i};\n"));
    }
    let long_rep = run_case("long", &long_src);
    assert!(!long_rep.passed);
    let long_diag = long_rep
        .diagnostics
        .iter()
        .find(|d| d.rule == "ARCH-011" && d.message.contains("max 120"))
        .expect("Expected ARCH-011 >120 lines diagnostic");
    assert_eq!((long_diag.line, long_diag.col), (1, 1));

    let loop_rep = run_case(
        "loop",
        r#"
pub fn bad_loops(items: &[usize]) -> usize {
    let mut total = 0;
    for x in items { total += *x; }
    while total > 10 { total -= 1; }
    loop { break; }
    total
}
"#,
    );
    assert!(!loop_rep.passed);
    assert_eq!(
        loop_rep
            .diagnostics
            .iter()
            .filter(|d| d.rule == "ARCH-011")
            .count(),
        3
    );

    let regex_rep = run_case(
        "regex",
        "use regex::Regex;\npub fn bad_rx() { let _rx = Regex::new(r\"^org$\"); }\n",
    );
    assert!(!regex_rep.passed);
    assert_eq!(
        regex_rep
            .diagnostics
            .iter()
            .filter(|d| d.rule == "ARCH-011")
            .count(),
        2
    );

    let io_rep = run_case(
        "io",
        concat!(
            "pub fn bad_io() {\n",
            "    let _ = std::fs::read_to_string(\"/tmp/a\");\n",
            "    let _ = reqwest::blocking::get(\"https://api.example.com\");\n",
            "}\n",
        ),
    );
    assert!(!io_rep.passed);
    assert_eq!(
        io_rep
            .diagnostics
            .iter()
            .filter(|d| d.rule == "ARCH-011")
            .count(),
        2
    );

    let mut clean_src = String::from("//! Thin Composition Root manifest.\n\n");
    for i in 0..80 {
        clean_src.push_str(&format!("// architectural comment {i}\n"));
    }
    clean_src.push_str(
        "pub struct Wire;\nimpl Default for Wire {\n    fn default() -> Self { Self }\n}\n",
    );
    for i in 0..50 {
        clean_src.push_str(&format!("pub const W_{i}: usize = {i};\n"));
    }
    let clean_rep = run_case("clean", &clean_src);
    assert!(clean_rep.passed, "{:?}", clean_rep.diagnostics);
}

#[test]
fn anti_bypass_arch012_and_surface_io_arch004() {
    let tmp = std::env::temp_dir().join(format!("crux-antibypass-rs-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let write = |rel: &str, content: &str| {
        let p = tmp.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, content).unwrap();
    };

    write(
        "src/yolo/bypass.rs",
        "pub fn pay() { let _ = reqwest::blocking::get(\"https://api.stripe.com\"); }\n",
    );
    write(
        "src/surface/http_pay.rs",
        "pub fn pay() { let _ = std::fs::read_to_string(\"/tmp/a\"); let _ = stripe::Client; }\n",
    );
    write(
        "src/clouds/payments/fake.rs",
        "pub fn charge() { let _ = sqlx::query(\"SELECT 1\"); }\n",
    );
    write(
        "src/clouds/payments/adapter.rs",
        "pub fn charge() { let _ = reqwest::blocking::get(\"https://api.stripe.com\"); }\n",
    );
    write("src/lib.rs", "pub const OK: bool = true;\n");

    let rep = run_rust_arch_lint(&tmp);
    assert!(!rep.passed);

    let arch012: Vec<&str> = rep
        .diagnostics
        .iter()
        .filter(|d| d.rule == "ARCH-012")
        .map(|d| d.file.as_str())
        .collect();
    assert_eq!(arch012, vec!["src/yolo/bypass.rs"]);

    let arch004: BTreeSet<&str> = rep
        .diagnostics
        .iter()
        .filter(|d| d.rule == "ARCH-004")
        .map(|d| d.file.as_str())
        .collect();
    assert!(arch004.contains("src/yolo/bypass.rs"));
    assert!(arch004.contains("src/surface/http_pay.rs"));
    assert!(arch004.contains("src/clouds/payments/fake.rs"));
    assert!(!arch004.contains("src/clouds/payments/adapter.rs"));
    assert!(!arch004.contains("src/lib.rs"));

    let clean = run_rust_arch_lint_with_options(
        &tmp,
        &LintOptions {
            src_dir: "src".to_string(),
            excludes: vec![
                "yolo/".to_string(),
                "http_pay.rs".to_string(),
                "fake.rs".to_string(),
            ],
            allow_cli_main: false,
        },
    );
    let _ = fs::remove_dir_all(&tmp);
    assert!(clean.passed, "{:?}", clean.diagnostics);
    assert_eq!(clean.files_checked, 2);
}
