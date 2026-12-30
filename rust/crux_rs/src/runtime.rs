//! Crux v3.0 Declarative Micro-Kernel for Rust (`std` only).
//!
//! Provides the flat Composition Root ([`CruxApp`]) and enforced 4-stage command
//! dispatch pipeline:
//!
//! 1. **Policy Gate** — deny unauthorized principals before any sync executes.
//! 2. **Sync** — run the registered pure state transition handler.
//! 3. **Effect Scrubbing** — redact sink payloads fail-closed using the merged cloud schema.
//! 4. **Automatic Redaction** — emit fail-closed redacted telemetry for every dispatch.

use std::collections::{BTreeMap, BTreeSet};

use crate::adversarial::adversarial_principals;
use crate::types::{
    DataClassification, Effect, ExecutionContext, LawDefinition, PolicyDecision, PolicyEffect,
    Principal, Role,
};

/// Declarative specification for an external cloud boundary and its field classifications.
#[derive(Debug, Clone)]
pub struct CloudSpec {
    pub name: &'static str,
    pub label: &'static str,
    pub fields: Vec<(&'static str, DataClassification)>,
    pub operations: Vec<&'static str>,
}

/// Authorization policy evaluator callback taking `(principal, action, target_org_id)`.
pub type PolicyEvaluator = Box<dyn Fn(&Principal, &str, &str) -> PolicyDecision>;

/// Pure sync handler callback taking `(state, payload, ctx)` and returning [`SyncStepResult`].
pub type SyncRunner<S> =
    Box<dyn Fn(S, &BTreeMap<String, String>, &ExecutionContext) -> SyncStepResult<S>>;

/// Declarative authorization policy covering a declared list of action names.
pub struct PolicySpec {
    pub actions: Vec<&'static str>,
    pub evaluate: PolicyEvaluator,
}

/// Outcome returned by a pure sync handler before effect scrubbing and redaction.
#[derive(Debug, Clone)]
pub struct SyncStepResult<S> {
    pub status: &'static str,
    pub reason: String,
    pub next_state: S,
    pub effects: Vec<Effect>,
    pub telemetry: Vec<BTreeMap<String, String>>,
}

/// Declarative registration binding an action identifier to its pure sync runner.
pub struct SyncSpec<S> {
    pub action: &'static str,
    pub description: &'static str,
    pub run: SyncRunner<S>,
}

/// Declarative MCP widget manifest with CSP allowlist and text fallback renderer.
pub struct WidgetSpec {
    pub uri: &'static str,
    pub title: &'static str,
    pub allowed_domains: Vec<&'static str>,
    pub has_text_fallback: bool,
    pub render_text_fallback: Box<dyn Fn(&str) -> String>,
}

/// Final outcome returned by [`CruxApp::dispatch`] after all 4 stages complete.
#[derive(Debug, Clone)]
pub struct DispatchResult<S> {
    pub status: &'static str,
    pub reason: String,
    pub next_state: S,
    pub effects: Vec<Effect>,
    pub redacted_telemetry: Vec<BTreeMap<String, String>>,
}

/// Canonical actor entry evaluated in a [`PolicyMatrix`].
#[derive(Debug, Clone)]
pub struct PolicyMatrixActor {
    pub id: &'static str,
    pub label: &'static str,
    pub group: &'static str,
    pub principal: Principal,
}

/// Single `(action, actor)` authorization decision cell in a [`PolicyMatrix`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PolicyMatrixCell {
    pub actor_id: &'static str,
    pub effect: PolicyEffect,
    pub reason: String,
}

/// All actor decisions for a single declared action in a [`PolicyMatrix`].
#[derive(Debug, Clone)]
pub struct PolicyMatrixRow {
    pub action: &'static str,
    pub cells: Vec<PolicyMatrixCell>,
}

/// Full authorization matrix across every declared action and canonical principal.
#[derive(Debug, Clone)]
pub struct PolicyMatrix {
    pub target_org_id: String,
    pub actors: Vec<PolicyMatrixActor>,
    pub rows: Vec<PolicyMatrixRow>,
}

const CANONICAL_AGENT_SCOPES: &[&str] = &[
    "courses:read",
    "courses:write",
    "courses:delete",
    "billing:read",
    "billing:refund",
    "tickets:write",
    "excel:run",
    "gdpr:erase",
];

fn classification_rank(classification: DataClassification) -> u8 {
    match classification {
        DataClassification::Public => 0,
        DataClassification::Internal => 1,
        DataClassification::Pii => 2,
        DataClassification::Secret => 3,
    }
}

/// Redact a string key-value payload fail-closed against a field classification schema.
///
/// Keys absent from `schema` default to [`DataClassification::Pii`] so undeclared
/// fields are never emitted raw to sinks or telemetry.
pub fn redact_with_schema(
    payload: &BTreeMap<String, String>,
    schema: &BTreeMap<String, DataClassification>,
) -> BTreeMap<String, String> {
    payload
        .iter()
        .map(|(key, value)| {
            let level = schema.get(key).copied().unwrap_or(DataClassification::Pii);
            let safe = match level {
                DataClassification::Secret => "[REDACTED_SECRET]".to_string(),
                DataClassification::Pii => format!("[REDACTED_PII:{}ch]", value.len()),
                DataClassification::Public | DataClassification::Internal => value.clone(),
            };
            (key.clone(), safe)
        })
        .collect()
}

/// Merge cloud field schemas, keeping the strictest classification for each field name,
/// and collect the set of declared cloud names.
fn merge_field_schema(
    clouds: &[CloudSpec],
) -> (BTreeMap<String, DataClassification>, BTreeSet<String>) {
    let mut field_schema = BTreeMap::<String, DataClassification>::new();
    let mut declared_clouds = BTreeSet::new();

    for cloud in clouds {
        declared_clouds.insert(cloud.name.to_string());
        for &(field_name, level) in &cloud.fields {
            let should_update = field_schema
                .get(field_name)
                .map(|prev| classification_rank(level) > classification_rank(*prev))
                .unwrap_or(true);
            if should_update {
                field_schema.insert(field_name.to_string(), level);
            }
        }
    }

    (field_schema, declared_clouds)
}

/// Build a fail-closed denied [`DispatchResult`] with redacted audit telemetry.
fn denied_result<S>(
    reason: String,
    state: S,
    payload: &BTreeMap<String, String>,
    schema: &BTreeMap<String, DataClassification>,
) -> DispatchResult<S> {
    DispatchResult {
        status: "denied",
        reason,
        next_state: state,
        effects: Vec::new(),
        redacted_telemetry: vec![redact_with_schema(payload, schema)],
    }
}

/// Scrub sink effect payloads and append redacted sink + custom telemetry records.
fn scrub_effects(
    effects: Vec<Effect>,
    custom_telemetry: &[BTreeMap<String, String>],
    dispatch_payload: &BTreeMap<String, String>,
    schema: &BTreeMap<String, DataClassification>,
) -> (Vec<Effect>, Vec<BTreeMap<String, String>>) {
    let mut redacted_telemetry = vec![redact_with_schema(dispatch_payload, schema)];
    let mut safe_effects = Vec::with_capacity(effects.len());

    for effect in effects {
        match effect {
            Effect::Sink {
                cloud,
                event,
                payload: sink_payload,
                requires_consent,
            } => {
                let redacted = redact_with_schema(&sink_payload, schema);
                redacted_telemetry.push(redacted.clone());
                safe_effects.push(Effect::Sink {
                    cloud,
                    event,
                    payload: redacted,
                    requires_consent,
                });
            }
            critical => safe_effects.push(critical),
        }
    }

    for entry in custom_telemetry {
        redacted_telemetry.push(redact_with_schema(entry, schema));
    }

    (safe_effects, redacted_telemetry)
}

/// Build the 11 canonical trusted and adversarial actors for policy matrix evaluation.
fn canonical_matrix_actors(target_org_id: &str) -> Vec<PolicyMatrixActor> {
    let adv = adversarial_principals(target_org_id);
    let scopes: Vec<String> = CANONICAL_AGENT_SCOPES
        .iter()
        .map(|s| (*s).to_string())
        .collect();

    vec![
        PolicyMatrixActor {
            id: "owner",
            label: "Owner (User)",
            group: "trusted",
            principal: Principal::User {
                user_id: "u_owner".to_string(),
                org_id: target_org_id.to_string(),
                role: Role::Owner,
            },
        },
        PolicyMatrixActor {
            id: "approvedAgent",
            label: "Approved Agent",
            group: "trusted",
            principal: Principal::Agent {
                agent_id: "agent_approved".to_string(),
                delegated_by: "u_owner".to_string(),
                org_id: target_org_id.to_string(),
                scopes,
                approval_token: Some("human-ok-approved".to_string()),
            },
        },
        PolicyMatrixActor {
            id: "verifiedWebhook",
            label: "Verified Webhook",
            group: "trusted",
            principal: Principal::Webhook {
                provider: "stripe".to_string(),
                verified_signature: true,
            },
        },
        PolicyMatrixActor {
            id: "system",
            label: "System Reconciler",
            group: "trusted",
            principal: Principal::System {
                job: "reconciler".to_string(),
            },
        },
        PolicyMatrixActor {
            id: "crossTenantAttacker",
            label: "Cross-Tenant Attacker",
            group: "adversarial",
            principal: adv.cross_tenant_attacker,
        },
        PolicyMatrixActor {
            id: "readOnlyViewer",
            label: "Read-Only Viewer",
            group: "adversarial",
            principal: adv.read_only_viewer,
        },
        PolicyMatrixActor {
            id: "unapprovedAgent",
            label: "Unapproved Agent",
            group: "adversarial",
            principal: adv.unapproved_agent,
        },
        PolicyMatrixActor {
            id: "blankTokenAgent",
            label: "Blank-Token Agent",
            group: "adversarial",
            principal: adv.blank_token_agent,
        },
        PolicyMatrixActor {
            id: "wrongScopeAgent",
            label: "Wrong-Scope Agent",
            group: "adversarial",
            principal: adv.wrong_scope_agent,
        },
        PolicyMatrixActor {
            id: "unverifiedWebhook",
            label: "Unverified Webhook",
            group: "adversarial",
            principal: adv.unverified_webhook,
        },
        PolicyMatrixActor {
            id: "wrongProviderWebhook",
            label: "Wrong-Provider Webhook",
            group: "adversarial",
            principal: adv.wrong_provider_webhook,
        },
    ]
}

/// Flat Composition Root wiring clouds, authorization policy, pure syncs, laws, and widgets.
///
/// Every command flows through [`CruxApp::dispatch`], guaranteeing the 4-stage pipeline:
/// `Policy Gate -> Sync -> Effect Scrubbing -> Automatic Redaction`.
pub struct CruxApp<S> {
    pub name: &'static str,
    pub target_org_id: String,
    pub clouds: Vec<CloudSpec>,
    pub policy: PolicySpec,
    pub syncs: Vec<SyncSpec<S>>,
    pub laws: Vec<LawDefinition<S>>,
    pub widgets: Vec<WidgetSpec>,
    pub field_schema: BTreeMap<String, DataClassification>,
    declared_clouds: BTreeSet<String>,
}

impl<S> CruxApp<S> {
    /// Assemble a new [`CruxApp`] and derive its merged strictest field schema.
    pub fn new(
        name: &'static str,
        target_org_id: &str,
        clouds: Vec<CloudSpec>,
        policy: PolicySpec,
        syncs: Vec<SyncSpec<S>>,
        laws: Vec<LawDefinition<S>>,
        widgets: Vec<WidgetSpec>,
    ) -> Self {
        let (field_schema, declared_clouds) = merge_field_schema(&clouds);
        Self {
            name,
            target_org_id: target_org_id.to_string(),
            clouds,
            policy,
            syncs,
            laws,
            widgets,
            field_schema,
            declared_clouds,
        }
    }

    /// Return the set of external cloud names declared in this composition root.
    pub fn declared_clouds(&self) -> &BTreeSet<String> {
        &self.declared_clouds
    }

    /// Execute the 4-stage enforced dispatch pipeline:
    ///
    /// 1. **Policy Gate**: evaluate authorization; fail-closed on deny before touching state.
    /// 2. **Sync**: look up and execute the registered pure sync transition.
    /// 3. **Effect Scrubbing**: redact every [`Effect::Sink`] payload against `field_schema`.
    /// 4. **Automatic Redaction**: return fail-closed redacted dispatch, sink, and sync telemetry.
    pub fn dispatch(
        &self,
        ctx: &ExecutionContext,
        action: &str,
        target_org_id: &str,
        payload: &BTreeMap<String, String>,
        state: S,
    ) -> DispatchResult<S> {
        // Stage 1 — Policy Gate
        let decision = (self.policy.evaluate)(&ctx.principal, action, target_org_id);
        if decision.effect != PolicyEffect::Permit {
            return denied_result(decision.reason, state, payload, &self.field_schema);
        }

        // Stage 2 — Sync Lookup & Execution
        let Some(sync) = self.syncs.iter().find(|s| s.action == action) else {
            return denied_result(
                "unregistered_action".to_string(),
                state,
                payload,
                &self.field_schema,
            );
        };
        let step_res = (sync.run)(state, payload, ctx);

        // Stages 3 & 4 — Effect Scrubbing & Automatic Redaction
        let (safe_effects, redacted_telemetry) = scrub_effects(
            step_res.effects,
            &step_res.telemetry,
            payload,
            &self.field_schema,
        );

        DispatchResult {
            status: step_res.status,
            reason: step_res.reason,
            next_state: step_res.next_state,
            effects: safe_effects,
            redacted_telemetry,
        }
    }

    /// Evaluate every declared action against the 11 canonical trusted and adversarial actors.
    pub fn evaluate_policy_matrix(&self, target_org_id: &str) -> PolicyMatrix {
        let actors = canonical_matrix_actors(target_org_id);
        let rows = self
            .policy
            .actions
            .iter()
            .map(|&action| {
                let cells = actors
                    .iter()
                    .map(|actor| {
                        let decision =
                            (self.policy.evaluate)(&actor.principal, action, target_org_id);
                        PolicyMatrixCell {
                            actor_id: actor.id,
                            effect: decision.effect,
                            reason: decision.reason,
                        }
                    })
                    .collect();
                PolicyMatrixRow { action, cells }
            })
            .collect();

        PolicyMatrix {
            target_org_id: target_org_id.to_string(),
            actors,
            rows,
        }
    }
}
