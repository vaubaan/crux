/**
 * Rust 6-folder Post-AI Normal Form starter template for `crux init --lang rust`.
 */
import { writeFileEnsureDir } from './shared.js';

function buildRustRuntimeSource(): string {
  return `//! Zero-crate standalone Crux v3.0 Composition Root micro-kernel mirror.
//! Add \`crux_rs\` to Cargo.toml to swap directly to \`crux_rs::runtime\`.

use std::collections::BTreeMap;

pub struct CloudSpec {
    pub name: &'static str,
    pub fields: Vec<(&'static str, &'static str)>,
    pub operations: Vec<&'static str>,
}

pub struct PolicySpec {
    pub actions: Vec<&'static str>,
    pub evaluate: Box<dyn Fn(&str, &str, &str) -> (&'static str, String)>,
}

pub struct SyncStepResult<S> {
    pub status: &'static str,
    pub reason: String,
    pub next_state: S,
}

pub struct SyncSpec<S> {
    pub action: &'static str,
    pub run: Box<dyn Fn(S, &BTreeMap<String, String>) -> SyncStepResult<S>>,
}

pub struct DispatchResult<S> {
    pub status: &'static str,
    pub reason: String,
    pub next_state: S,
    pub redacted_telemetry: Vec<BTreeMap<String, String>>,
}

pub struct CruxApp<S> {
    pub name: &'static str,
    pub clouds: Vec<CloudSpec>,
    pub policy: PolicySpec,
    pub syncs: Vec<SyncSpec<S>>,
    schema: BTreeMap<String, &'static str>,
}

impl<S> CruxApp<S> {
    pub fn new(
        name: &'static str,
        clouds: Vec<CloudSpec>,
        policy: PolicySpec,
        syncs: Vec<SyncSpec<S>>,
    ) -> Self {
        let mut schema = BTreeMap::new();
        for c in &clouds {
            for (k, v) in &c.fields {
                schema.insert((*k).to_string(), *v);
            }
        }
        Self { name, clouds, policy, syncs, schema }
    }

    fn redact(&self, payload: &BTreeMap<String, String>) -> BTreeMap<String, String> {
        payload
            .iter()
            .map(|(k, v)| {
                let safe = match self.schema.get(k).copied().unwrap_or("pii") {
                    "secret" => "[REDACTED_SECRET]".to_string(),
                    "pii" => format!("[REDACTED_PII:{}ch]", v.len()),
                    _ => v.clone(),
                };
                (k.clone(), safe)
            })
            .collect()
    }

    pub fn dispatch(
        &self,
        actor: &str,
        action: &str,
        target_org_id: &str,
        payload: &BTreeMap<String, String>,
        state: S,
    ) -> DispatchResult<S> {
        let (effect, reason) = (self.policy.evaluate)(actor, action, target_org_id);
        if effect != "permit" {
            return DispatchResult {
                status: "denied",
                reason,
                next_state: state,
                redacted_telemetry: vec![self.redact(payload)],
            };
        }
        let Some(sync) = self.syncs.iter().find(|s| s.action == action) else {
            return DispatchResult {
                status: "denied",
                reason: "unregistered_action".to_string(),
                next_state: state,
                redacted_telemetry: vec![self.redact(payload)],
            };
        };
        let res = (sync.run)(state, payload);
        DispatchResult {
            status: res.status,
            reason: res.reason,
            next_state: res.next_state,
            redacted_telemetry: vec![self.redact(payload)],
        }
    }
}
`;
}

export function bootstrapRust(
  resolved: string,
  name: string,
  filesCreated: string[],
): void {
  const crateName = name.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();

  writeFileEnsureDir(
    resolved,
    'Cargo.toml',
    `[package]
name = "${crateName}"
version = "0.1.0"
edition = "2021"
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/lib.rs',
    `pub mod app;
pub mod clouds;
pub mod domain;
pub mod harness;
pub mod laws;
pub mod platform;
pub mod surface;
pub mod syncs;
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/platform/mod.rs',
    `pub mod runtime;
pub mod secrets;
pub mod telemetry;
`,
    filesCreated,
  );

  writeFileEnsureDir(resolved, 'src/platform/runtime.rs', buildRustRuntimeSource(), filesCreated);

  writeFileEnsureDir(
    resolved,
    'src/platform/secrets.rs',
    `//! Sole authorized std::env::var access point in this Rust crate (enforced by ARCH-001).

pub fn load_stripe_key(is_dst: bool) -> String {
    if is_dst {
        return "fake".to_string();
    }
    std::env::var("STRIPE_RESTRICTED_KEY").unwrap_or_default()
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/platform/telemetry.rs',
    `//! Schema-driven PII/secret redactor.

pub fn redact_field(level: &str, value: &str) -> String {
    match level {
        "secret" => "[REDACTED_SECRET]".to_string(),
        "pii" => format!("[REDACTED_PII:{}ch]", value.len()),
        _ => value.to_string(),
    }
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/mod.rs',
    `pub mod stripe {
    pub mod adapter;
    pub mod contract;
    pub mod fake;
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/contract.rs',
    `pub const FIELD_CLASSIFICATIONS: &[(&str, &str)] = &[
    ("customer_id", "internal"),
    ("user_id", "internal"),
    ("email", "pii"),
    ("api_key", "secret"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StripeSubStatus {
    None,
    Active,
    Canceled,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CallOutcome<T> {
    Ok(T),
    Rejected { code: String, retryable: bool },
    AmbiguousTimeout,
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/fake.rs',
    `use std::collections::BTreeMap;
use super::contract::StripeSubStatus;

#[derive(Debug, Default)]
pub struct FakeStripeState {
    pub subscriptions: BTreeMap<String, StripeSubStatus>,
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/adapter.rs',
    `use super::contract::{CallOutcome, StripeSubStatus};

pub fn fetch_subscription(_api_key: &str, _customer_id: &str) -> CallOutcome<StripeSubStatus> {
    CallOutcome::AmbiguousTimeout
}
`,
    filesCreated,
  );

  writeFileEnsureDir(resolved, 'src/domain/mod.rs', 'pub mod policies;\n', filesCreated);

  writeFileEnsureDir(
    resolved,
    'src/domain/policies.rs',
    `//! Pure default-deny authorization policy engine.

pub fn can_mutate(
    actor: &str,
    actor_org: &str,
    target_org: &str,
    sensitive: bool,
    has_approval: bool,
) -> bool {
    if actor == "system" || actor == "webhook" {
        return true;
    }
    if actor_org != target_org {
        return false;
    }
    if actor == "agent" {
        return if sensitive { has_approval } else { true };
    }
    actor == "user"
}
`,
    filesCreated,
  );

  writeFileEnsureDir(resolved, 'src/syncs/mod.rs', 'pub mod billing;\n', filesCreated);

  writeFileEnsureDir(
    resolved,
    'src/syncs/billing.rs',
    `//! Pure deterministic Rust sync (zero println!, zero std::env, zero std::fs, zero SystemTime).

use std::collections::{BTreeMap, BTreeSet};
use crate::clouds::stripe::contract::StripeSubStatus;
use crate::domain::policies::can_mutate;

pub fn on_stripe_subscription_changed(
    pro_access: &mut BTreeMap<String, bool>,
    processed_events: &mut BTreeSet<String>,
    event_id: &str,
    user_id: &str,
    org_id: &str,
    status: StripeSubStatus,
) -> &'static str {
    if !can_mutate("webhook", org_id, org_id, false, false) {
        return "denied";
    }
    if processed_events.contains(event_id) {
        return "deduped";
    }
    processed_events.insert(event_id.to_string());
    pro_access.insert(user_id.to_string(), status == StripeSubStatus::Active);
    "applied"
}
`,
    filesCreated,
  );

  writeFileEnsureDir(resolved, 'src/laws/mod.rs', 'pub mod billing;\n', filesCreated);

  writeFileEnsureDir(
    resolved,
    'src/laws/billing.rs',
    `use std::collections::BTreeMap;
use crate::clouds::stripe::contract::StripeSubStatus;

pub fn check_access_matches_stripe(
    pro_access: &BTreeMap<String, bool>,
    stripe_subs: &BTreeMap<String, StripeSubStatus>,
) -> Result<(), String> {
    for (uid, st) in stripe_subs {
        let local = *pro_access.get(uid).unwrap_or(&false);
        if local != (*st == StripeSubStatus::Active) {
            return Err(format!("Drift for {uid}"));
        }
    }
    Ok(())
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/app.rs',
    `//! Crux v3.0 Composition Root (\`src/app.rs\`).
//! All surface handlers route mutations through \`app.dispatch(...)\` (enforced by ARCH-010).

use crate::clouds::stripe::contract::{StripeSubStatus, FIELD_CLASSIFICATIONS};
use crate::domain::policies::can_mutate;
use crate::harness::StarterWorld;
use crate::platform::runtime::{CloudSpec, CruxApp, PolicySpec, SyncSpec, SyncStepResult};
use crate::syncs::billing::on_stripe_subscription_changed;

pub fn build_app() -> CruxApp<StarterWorld> {
    CruxApp::new(
        "${name}",
        vec![CloudSpec {
            name: "stripe",
            fields: FIELD_CLASSIFICATIONS.to_vec(),
            operations: vec!["fetch_subscription"],
        }],
        PolicySpec {
            actions: vec!["webhook.stripe"],
            evaluate: Box::new(|actor, _action, target_org| {
                if can_mutate(actor, target_org, target_org, false, false) {
                    ("permit", "policy_permitted".to_string())
                } else {
                    ("forbid", "policy_denied".to_string())
                }
            }),
        },
        vec![SyncSpec {
            action: "webhook.stripe",
            run: Box::new(|mut world, payload| {
                world.step_counter += 1;
                let event_id = payload
                    .get("event_id")
                    .cloned()
                    .unwrap_or_else(|| format!("evt_{}", world.step_counter));
                let user_id = payload
                    .get("user_id")
                    .cloned()
                    .unwrap_or_else(|| "u1".to_string());
                let org_id = payload
                    .get("org_id")
                    .cloned()
                    .unwrap_or_else(|| "orgA".to_string());
                let status = match payload.get("status").map(|s| s.as_str()) {
                    Some("canceled") => StripeSubStatus::Canceled,
                    _ => StripeSubStatus::Active,
                };
                let outcome = on_stripe_subscription_changed(
                    &mut world.pro_access,
                    &mut world.processed_events,
                    &event_id,
                    &user_id,
                    &org_id,
                    status,
                );
                SyncStepResult {
                    status: outcome,
                    reason: format!("stripe_{status:?}"),
                    next_state: world,
                }
            }),
        }],
    )
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/surface/mod.rs',
    `pub mod mcp_handler;
pub mod widgets {
    pub mod billing_status_widget;
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/surface/mcp_handler.rs',
    `//! ARCH-010 compliant Rust surface handler: routes commands strictly through \`crate::app\`.

use std::collections::BTreeMap;

use crate::app::build_app;
use crate::harness::StarterWorld;
use crate::platform::runtime::DispatchResult;

pub fn handle_surface_command(
    actor: &str,
    action: &str,
    target_org_id: &str,
    payload: &BTreeMap<String, String>,
    state: StarterWorld,
) -> DispatchResult<StarterWorld> {
    build_app().dispatch(actor, action, target_org_id, payload, state)
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/surface/widgets/billing_status_widget.rs',
    `//! MCP App (SEP-1865) stateless widget manifest with zero external network domains.

pub struct WidgetManifest {
    pub id: &'static str,
    pub resource_uri: &'static str,
    pub allowed_domains: &'static [&'static str],
    pub has_text_fallback: bool,
}

pub const BILLING_STATUS_WIDGET: WidgetManifest = WidgetManifest {
    id: "billing-status",
    resource_uri: "ui://billing-status",
    allowed_domains: &[],
    has_text_fallback: true,
};
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/harness.rs',
    `//! Starter Rust DST & Behavioral Diff Harness (Crux v3.0).
//!
//! - Auto-derived state fingerprint via \`crux_rs::canonical_debug_fingerprint(world)\`.
//! - Batteries-included Adversarial Pack via \`crux_rs::adversarial_principals\`.

use std::collections::{BTreeMap, BTreeSet};

use crate::clouds::stripe::contract::StripeSubStatus;
use crate::clouds::stripe::fake::FakeStripeState;
use crate::laws::billing::check_access_matches_stripe;
use crate::syncs::billing::on_stripe_subscription_changed;

#[derive(Debug, Default)]
pub struct StarterWorld {
    pub pro_access: BTreeMap<String, bool>,
    pub processed_events: BTreeSet<String>,
    pub stripe: FakeStripeState,
    pub step_counter: usize,
}

pub fn run_smoke_step(
    world: &mut StarterWorld,
    status: StripeSubStatus,
) -> Result<&'static str, String> {
    world.step_counter += 1;
    world.stripe.subscriptions.insert("u1".to_string(), status);
    let event_id = format!("evt_{}", world.step_counter);
    let outcome = on_stripe_subscription_changed(
        &mut world.pro_access,
        &mut world.processed_events,
        &event_id,
        "u1",
        "orgA",
        status,
    );
    check_access_matches_stripe(&world.pro_access, &world.stripe.subscriptions)?;
    Ok(outcome)
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    '.github/workflows/post-ai-ci.yml',
    `name: Post-AI Verification Gates (Rust)
on: [pull_request, merge_group]
jobs:
  gates:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: cargo test
`,
    filesCreated,
  );
}
