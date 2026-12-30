use std::env;
use std::process;

use crux_rs::adversarial::audit_adversarial_coverage;
use crux_rs::dst_engine::{
    compute_behavioral_diff, elicit_ambiguous_scenarios, run_dst_verification, SimulatableSystem,
};
use ticket_box::harness::TicketBoxSystem;
use ticket_box::platform::telemetry::{emit_stderr, emit_stdout};
use ticket_box::syncs::ticket_syncs::TicketVariant;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("verify");

    match cmd {
        "verify" => {
            let buggy = args.iter().any(|a| a == "--buggy");
            let seeds: usize = args
                .windows(2)
                .find(|w| w[0] == "--seeds")
                .and_then(|w| w[1].parse().ok())
                .unwrap_or(150);
            let variant_flag = args
                .windows(2)
                .find(|w| w[0] == "--variant")
                .map(|w| w[1].as_str());
            let (variant, label) = match variant_flag {
                Some("buggy_oversell") => {
                    (TicketVariant::BuggyOversell, "ticket-box (buggy_oversell)")
                }
                Some("buggy_leak") => (TicketVariant::BuggyLeak, "ticket-box (buggy_leak)"),
                Some("refactored") => (TicketVariant::Refactored, "ticket-box (refactored)"),
                _ if buggy => (TicketVariant::BuggyOversell, "ticket-box (buggy_oversell)"),
                _ => (TicketVariant::Clean, "ticket-box (clean)"),
            };
            let sys = TicketBoxSystem::new(variant, label);
            let rep = run_dst_verification(&sys, seeds, 18, 0.35);
            let init_principals: Vec<_> = sys
                .generate_actions(&sys.init_world())
                .into_iter()
                .map(|a| a.principal)
                .collect();
            let adv = audit_adversarial_coverage(&init_principals, "orgA");

            emit_stdout(&format!(
                "[Gate 2: Rust Chaos DST] System=\"{}\" Seeds={} Steps={} Faults={} Laws={}",
                rep.system_name,
                rep.seeds_run,
                rep.total_steps_executed,
                rep.faults_injected,
                rep.laws_checked
            ));
            emit_stdout(&format!(
                "  Chaos Survival Score: {}% | Adversarial Coverage: {}/4 ({}%)",
                rep.chaos_survival_rate,
                adv.covered.len(),
                adv.score
            ));
            if rep.passed && adv.passed {
                emit_stdout(&format!(
                    "  PASS — All {} safety, security, GDPR, and liveness invariants held under chaos.",
                    rep.laws_checked
                ));
                process::exit(0);
            }
            if let Some(f) = rep.first_failure {
                emit_stderr(&format!(
                    "  FAIL — Law violated: [{:?}] {} (seed={}): {}",
                    f.law_kind, f.law_name, f.seed, f.reason
                ));
            }
            process::exit(1);
        }
        "diff" => {
            let behavior_change = args.iter().any(|a| a == "behavior-change");
            let base = TicketBoxSystem::new(TicketVariant::Clean, "main (rust)");
            let cand = if behavior_change {
                TicketBoxSystem::new(TicketVariant::BuggyOversell, "PR (behavior-change)")
            } else {
                TicketBoxSystem::new(TicketVariant::Refactored, "PR (refactored)")
            };
            let d = compute_behavioral_diff(&base, &cand, 3, 60);
            emit_stdout(&format!(
                "[Gate 3a: Rust Behavioral Diff] {} vs {}",
                d.base_name, d.candidate_name
            ));
            emit_stdout(&format!(
                "  Explored transitions: base={}, candidate={}",
                d.base_edges_count, d.candidate_edges_count
            ));
            emit_stdout(&format!(
                "  Added={} | Removed={} | BehavioralDiffEmpty={} | AutoMergeRefactor={}",
                d.added_transitions.len(),
                d.removed_transitions.len(),
                d.is_empty,
                d.auto_merge_refactor_allowed
            ));
            process::exit(0);
        }
        "elicit" => {
            let sys = TicketBoxSystem::new(TicketVariant::Clean, "ticket-box (rust)");
            let scens = elicit_ambiguous_scenarios(&sys, 3, 60);
            emit_stdout(&format!(
                "[Gate 3b: Rust Scenario Elicitation] Found {} unclassified edge-case(s):",
                scens.len()
            ));
            for s in scens {
                emit_stdout(&format!(
                    "  [{}] {} -> ({})",
                    s.id, s.signature, s.resulting_state
                ));
            }
            process::exit(0);
        }
        _ => {
            emit_stderr("Usage: ticket_box [verify|diff|elicit]");
            process::exit(1);
        }
    }
}
