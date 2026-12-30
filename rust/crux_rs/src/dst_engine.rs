//! Gates 2 & 3 — Rust Deterministic Simulation Testing (DST), Behavioral Diff & Scenario Elicitation.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fmt::Debug;

use crate::types::{LawDefinition, LawKind};

/// Auto-derived canonical state fingerprint for any `World: Debug` (zero forgotten fields!).
/// Normalizes negative zero (`-0.0` -> `0.0`) outside quoted string literals while preserving
/// exact struct/enum/collection structure. Use deterministic collections (`BTreeMap`, `BTreeSet`)
/// in `World` so `Debug` output is 100% deterministic across runs.
pub fn canonical_debug_fingerprint<T: Debug>(world: &T) -> String {
    normalize_neg_zero_in_debug(&format!("{world:?}"))
}

fn normalize_neg_zero_in_debug(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;

    while i < len {
        let next_char = raw[i..].chars().next().unwrap();
        if in_string {
            out.push(next_char);
            if escaped {
                escaped = false;
            } else if next_char == '\\' {
                escaped = true;
            } else if next_char == '"' {
                in_string = false;
            }
            i += next_char.len_utf8();
            continue;
        }

        if next_char == '"' {
            in_string = true;
            out.push(next_char);
            i += 1;
            continue;
        }

        if raw[i..].starts_with("-0.0") {
            let prev_ok = i == 0
                || !matches!(
                    bytes[i - 1] as char,
                    '0'..='9' | 'a'..='z' | 'A'..='Z' | '_' | '.'
                );
            let after_idx = i + 4;
            let next_ok = after_idx >= len
                || !matches!(
                    bytes[after_idx] as char,
                    '0'..='9' | 'a'..='z' | 'A'..='Z' | '_' | '.'
                );
            if prev_ok && next_ok {
                out.push_str("0.0");
                i += 4;
                continue;
            }
        }

        // Advance by full UTF-8 character to safely preserve non-ASCII text in Debug output
        let next_char = raw[i..].chars().next().unwrap();
        out.push(next_char);
        i += next_char.len_utf8();
    }

    out
}

/// Blanket helper trait so any `World: Debug` (with `BTreeMap`/`BTreeSet`) can call
/// `world.canonical_fingerprint()` directly inside `SimulatableSystem::fingerprint`.
pub trait CanonicalFingerprint {
    fn canonical_fingerprint(&self) -> String;
}

impl<T: Debug> CanonicalFingerprint for T {
    fn canonical_fingerprint(&self) -> String {
        canonical_debug_fingerprint(self)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FaultMode {
    Normal,
    DuplicateWebhook,
    AmbiguousTimeoutSucceeded,
    AmbiguousTimeoutFailed,
}

/// Deterministic Mulberry32 PRNG — exact match with TypeScript and Python.
pub struct SeededRng {
    state: u32,
}

impl SeededRng {
    pub fn new(seed: u32) -> Self {
        Self { state: seed }
    }

    pub fn next_f64(&mut self) -> f64 {
        self.state = self.state.wrapping_add(0x6D2B_79F5);
        let mut t = (self.state ^ (self.state >> 15)).wrapping_mul(1 | self.state);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        let out = t ^ (t >> 14);
        (out as f64) / 4294967296.0
    }

    pub fn next_index(&mut self, len: usize) -> usize {
        ((self.next_f64() * (len as f64)) as usize).min(len.saturating_sub(1))
    }
}

#[derive(Debug, Clone)]
pub struct SimStepLog {
    pub step: usize,
    pub action: String,
    pub fault: Option<String>,
    pub outcome: String,
}

pub trait SimulatableSystem {
    type World;
    type Action: Clone;

    fn name(&self) -> &str;
    fn init_world(&self) -> Self::World;
    fn generate_actions(&self, world: &Self::World) -> Vec<Self::Action>;
    fn describe_action(&self, action: &Self::Action) -> String;
    fn step(
        &self,
        world: &mut Self::World,
        action: &Self::Action,
        fault: FaultMode,
    ) -> (String, Option<String>);
    fn reconcile(&self, world: &mut Self::World, max_ticks: usize) -> usize;
    fn is_settled(&self, world: &Self::World) -> bool;
    /// Canonical observable state fingerprint.
    /// Tip: For any `World: Debug` using `BTreeMap`/`BTreeSet`, implement as
    /// `canonical_debug_fingerprint(world)` (or `world.canonical_fingerprint()`) for zero forgotten fields!
    fn fingerprint(&self, world: &Self::World) -> String;
    fn observable_summary(&self, world: &Self::World) -> String;
    fn laws(&self) -> &[LawDefinition<Self::World>];
    fn known_scenario_signatures(&self) -> &[&str] {
        &[]
    }
}

#[derive(Debug, Clone)]
pub struct DstFailure {
    pub seed: usize,
    pub law_name: String,
    pub law_kind: LawKind,
    pub reason: String,
    pub trace: Vec<SimStepLog>,
    pub final_state_summary: String,
}

#[derive(Debug, Clone)]
pub struct DstReport {
    pub system_name: String,
    pub seeds_run: usize,
    pub total_steps_executed: usize,
    pub faults_injected: usize,
    pub laws_checked: usize,
    pub passed: bool,
    pub chaos_survival_rate: f64,
    pub first_failure: Option<DstFailure>,
}

pub fn run_dst_verification<S: SimulatableSystem>(
    system: &S,
    seeds: usize,
    max_steps_per_seed: usize,
    fault_prob: f64,
) -> DstReport {
    let mut total_steps = 0usize;
    let mut faults_injected = 0usize;
    let mut survived = 0usize;
    let mut first_failure: Option<DstFailure> = None;

    let laws = system.laws();

    for seed in 1..=seeds {
        let mut rng = SeededRng::new((seed as u32).wrapping_mul(2_654_435_761));
        let mut world = system.init_world();
        let mut trace = Vec::new();
        let mut failed: Option<DstFailure> = None;

        for step_idx in 1..=max_steps_per_seed {
            let candidates = system.generate_actions(&world);
            if candidates.is_empty() {
                break;
            }
            let action = &candidates[rng.next_index(candidates.len())];
            let fault_mode = if rng.next_f64() < fault_prob {
                let r = rng.next_f64();
                if r < 0.34 {
                    FaultMode::DuplicateWebhook
                } else if r < 0.67 {
                    FaultMode::AmbiguousTimeoutSucceeded
                } else {
                    FaultMode::AmbiguousTimeoutFailed
                }
            } else {
                FaultMode::Normal
            };

            let (outcome, fault_label) = system.step(&mut world, action, fault_mode);
            total_steps += 1;
            if fault_label.is_some() {
                faults_injected += 1;
            }
            trace.push(SimStepLog {
                step: step_idx,
                action: system.describe_action(action),
                fault: fault_label,
                outcome,
            });

            // Immediate security invariants
            for law in laws.iter().filter(|l| l.kind == LawKind::Security) {
                if let Err(reason) = (law.check)(&world) {
                    failed = Some(DstFailure {
                        seed,
                        law_name: law.name.to_string(),
                        law_kind: law.kind,
                        reason,
                        trace: trace.clone(),
                        final_state_summary: system.observable_summary(&world),
                    });
                    break;
                }
            }
            if failed.is_some() {
                break;
            }

            if step_idx % 5 == 0 || step_idx == max_steps_per_seed {
                let ticks = system.reconcile(&mut world, 12);
                if ticks > 0 {
                    trace.push(SimStepLog {
                        step: step_idx,
                        action: "system.reconcile()".to_string(),
                        fault: None,
                        outcome: format!(
                            "ran {ticks} tick(s), settled={}",
                            system.is_settled(&world)
                        ),
                    });
                }

                for law in laws.iter().filter(|l| l.kind == LawKind::Liveness) {
                    if let Err(reason) = (law.check)(&world) {
                        failed = Some(DstFailure {
                            seed,
                            law_name: law.name.to_string(),
                            law_kind: law.kind,
                            reason,
                            trace: trace.clone(),
                            final_state_summary: system.observable_summary(&world),
                        });
                        break;
                    }
                }
                if failed.is_some() {
                    break;
                }

                if system.is_settled(&world) {
                    for law in laws
                        .iter()
                        .filter(|l| l.kind == LawKind::Safety || l.kind == LawKind::Gdpr)
                    {
                        if let Err(reason) = (law.check)(&world) {
                            failed = Some(DstFailure {
                                seed,
                                law_name: law.name.to_string(),
                                law_kind: law.kind,
                                reason,
                                trace: trace.clone(),
                                final_state_summary: system.observable_summary(&world),
                            });
                            break;
                        }
                    }
                }
                if failed.is_some() {
                    break;
                }
            }
        }

        if failed.is_none() {
            survived += 1;
        } else if first_failure.is_none() {
            first_failure = failed;
        }
    }

    let rate = ((survived as f64) / (seeds as f64) * 10000.0).round() / 100.0;
    DstReport {
        system_name: system.name().to_string(),
        seeds_run: seeds,
        total_steps_executed: total_steps,
        faults_injected,
        laws_checked: laws.len(),
        passed: survived == seeds,
        chaos_survival_rate: rate,
        first_failure,
    }
}

#[derive(Debug, Clone)]
pub struct TransitionEdge {
    pub from_fp: String,
    pub action: String,
    pub outcome: String,
    pub to_fp: String,
}

#[derive(Debug, Clone)]
pub struct BehavioralDiffReport {
    pub base_name: String,
    pub candidate_name: String,
    pub base_edges_count: usize,
    pub candidate_edges_count: usize,
    pub added_transitions: Vec<TransitionEdge>,
    pub removed_transitions: Vec<TransitionEdge>,
    pub is_empty: bool,
    pub auto_merge_refactor_allowed: bool,
}

fn explore_graph<S: SimulatableSystem>(
    system: &S,
    max_depth: usize,
    max_states: usize,
) -> BTreeMap<String, TransitionEdge> {
    let mut edges = BTreeMap::new();
    let mut visited = BTreeSet::new();
    let start = system.init_world();
    visited.insert(system.fingerprint(&start));
    let mut queue: VecDeque<(Vec<S::Action>, usize)> = VecDeque::new();
    queue.push_back((Vec::new(), 0));

    let replay = |actions: &[S::Action]| -> S::World {
        let mut w = system.init_world();
        for a in actions {
            system.step(&mut w, a, FaultMode::Normal);
            system.reconcile(&mut w, 6);
        }
        w
    };

    while let Some((actions_so_far, depth)) = queue.pop_front() {
        if depth >= max_depth || visited.len() >= max_states {
            continue;
        }
        let base_w = replay(&actions_so_far);
        let from_fp = system.fingerprint(&base_w);
        for act in system.generate_actions(&base_w) {
            let mut nxt_w = replay(&actions_so_far);
            let label = system.describe_action(&act);
            let (outcome, _) = system.step(&mut nxt_w, &act, FaultMode::Normal);
            system.reconcile(&mut nxt_w, 6);
            let to_fp = system.fingerprint(&nxt_w);
            let key = format!("{from_fp} --[{label} => {outcome}]--> {to_fp}");
            edges.entry(key).or_insert(TransitionEdge {
                from_fp: from_fp.clone(),
                action: label,
                outcome,
                to_fp: to_fp.clone(),
            });
            if !visited.contains(&to_fp) && visited.len() < max_states {
                visited.insert(to_fp);
                let mut next_path = actions_so_far.clone();
                next_path.push(act);
                queue.push_back((next_path, depth + 1));
            }
        }
    }

    edges
}

pub fn compute_behavioral_diff<S: SimulatableSystem>(
    base: &S,
    candidate: &S,
    max_depth: usize,
    max_states: usize,
) -> BehavioralDiffReport {
    let base_edges = explore_graph(base, max_depth, max_states);
    let cand_edges = explore_graph(candidate, max_depth, max_states);

    let added: Vec<TransitionEdge> = cand_edges
        .iter()
        .filter(|(k, _)| !base_edges.contains_key(*k))
        .map(|(_, e)| e.clone())
        .collect();
    let removed: Vec<TransitionEdge> = base_edges
        .iter()
        .filter(|(k, _)| !cand_edges.contains_key(*k))
        .map(|(_, e)| e.clone())
        .collect();

    let is_empty = added.is_empty() && removed.is_empty();
    BehavioralDiffReport {
        base_name: base.name().to_string(),
        candidate_name: candidate.name().to_string(),
        base_edges_count: base_edges.len(),
        candidate_edges_count: cand_edges.len(),
        added_transitions: added,
        removed_transitions: removed,
        is_empty,
        auto_merge_refactor_allowed: is_empty,
    }
}

#[derive(Debug, Clone)]
pub struct ElicitedScenario {
    pub id: String,
    pub signature: String,
    pub resulting_state: String,
}

const DOMAIN_AGNOSTIC_INTEREST_SIGNALS: &[&str] = &[
    "denied",
    "deny",
    "forbid",
    "rejected",
    "reject",
    "conflict",
    "pending",
    "reconcil",
    "compensat",
    "rollback",
    "fallback",
    "disconnect",
    "unplug",
    "detach",
    "kill",
    "terminate",
    "disable",
    "revoke",
    "suspend",
    "cancel",
    "delete",
    "erase",
    "purge",
    "drop",
    "outage",
    "timeout",
    "stale",
    "drift",
    "error",
    "fail",
    "webhook",
    "agent",
    "attack",
];

pub fn is_interesting_step_default(label: &str, outcome: &str, fault_label: Option<&str>) -> bool {
    if fault_label.is_some() {
        return true;
    }
    let hay = format!("{label} {outcome}").to_lowercase();
    DOMAIN_AGNOSTIC_INTEREST_SIGNALS
        .iter()
        .any(|tok| hay.contains(tok))
}

pub fn elicit_ambiguous_scenarios<S: SimulatableSystem>(
    system: &S,
    max_scenarios: usize,
    seeds: usize,
) -> Vec<ElicitedScenario> {
    elicit_ambiguous_scenarios_with_predicate(system, max_scenarios, seeds, |_, _, _, _| false)
}

pub fn elicit_ambiguous_scenarios_with_predicate<S, F>(
    system: &S,
    max_scenarios: usize,
    seeds: usize,
    mut is_interesting: F,
) -> Vec<ElicitedScenario>
where
    S: SimulatableSystem,
    F: FnMut(&str, &str, Option<&str>, &S::World) -> bool,
{
    let known: BTreeSet<&str> = system.known_scenario_signatures().iter().copied().collect();
    let mut seen = BTreeSet::new();
    let mut found = Vec::new();

    for seed in 1..=seeds {
        if found.len() >= max_scenarios {
            break;
        }
        let mut rng = SeededRng::new((seed as u32).wrapping_mul(1_013_904_223));
        let mut world = system.init_world();
        let mut seq = Vec::new();
        let mut interesting = false;
        let mut recorded = false;

        for step_idx in 1..=5 {
            let candidates = system.generate_actions(&world);
            if candidates.is_empty() {
                break;
            }
            let act = &candidates[rng.next_index(candidates.len())];
            let fmode = if rng.next_f64() < 0.35 {
                if rng.next_f64() < 0.5 {
                    FaultMode::DuplicateWebhook
                } else {
                    FaultMode::AmbiguousTimeoutSucceeded
                }
            } else {
                FaultMode::Normal
            };
            let label = system.describe_action(act);
            let (outcome, flabel) = system.step(&mut world, act, fmode);
            if is_interesting_step_default(&label, &outcome, flabel.as_deref())
                || is_interesting(&label, &outcome, flabel.as_deref(), &world)
            {
                interesting = true;
            }
            seq.push(match flabel {
                Some(f) => format!("{label} [{f}]"),
                None => label,
            });
            system.reconcile(&mut world, 6);

            if step_idx >= 3 && interesting {
                let sig = seq.join(" -> ");
                if !known.contains(sig.as_str()) && !seen.contains(&sig) {
                    seen.insert(sig.clone());
                    found.push(ElicitedScenario {
                        id: format!("SCEN-{}", found.len() + 1),
                        signature: sig,
                        resulting_state: system.observable_summary(&world),
                    });
                    recorded = true;
                    break;
                }
            }
        }

        if !recorded && seq.len() >= 2 && interesting && found.len() < max_scenarios {
            let sig = seq.join(" -> ");
            if !known.contains(sig.as_str()) && !seen.contains(&sig) {
                seen.insert(sig.clone());
                found.push(ElicitedScenario {
                    id: format!("SCEN-{}", found.len() + 1),
                    signature: sig,
                    resulting_state: system.observable_summary(&world),
                });
            }
        }
    }

    found
}
