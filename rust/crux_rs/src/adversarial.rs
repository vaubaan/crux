//! Batteries-included Adversarial Pack & Mechanical Coverage Audit for Rust DST harnesses.

use std::collections::BTreeSet;

use crate::dst_engine::FaultMode;
use crate::types::{Principal, Role};

/// Boundary & degenerate IEEE-754 f32 values for DSP/numeric/domain fuzzing.
pub const ADVERSARIAL_F32_VALUES: &[f32] = &[
    f32::NAN,
    f32::INFINITY,
    f32::NEG_INFINITY,
    -0.0_f32,
    1e9_f32,
    -1e9_f32,
];

/// Boundary index values for bounds-checking & overflow fuzzing.
pub const ADVERSARIAL_INDICES: &[usize] = &[0, usize::MAX / 2 + 1, usize::MAX];

/// Canonical distributed chaos fault modes.
pub const ADVERSARIAL_FAULTS: &[FaultMode] = &[
    FaultMode::DuplicateWebhook,
    FaultMode::AmbiguousTimeoutSucceeded,
    FaultMode::AmbiguousTimeoutFailed,
];

/// Mandatory adversarial categories verified by `audit_adversarial_coverage`.
pub const REQUIRED_ADVERSARIAL_CATEGORIES: &[&str] = &[
    "cross_tenant_actor",
    "unapproved_or_blank_agent",
    "unverified_or_wrong_webhook",
    "readonly_viewer",
];

#[derive(Debug, Clone)]
pub struct AdversarialPrincipals {
    pub cross_tenant_attacker: Principal,
    pub read_only_viewer: Principal,
    pub unapproved_agent: Principal,
    pub blank_token_agent: Principal,
    pub wrong_scope_agent: Principal,
    pub unverified_webhook: Principal,
    pub wrong_provider_webhook: Principal,
}

impl AdversarialPrincipals {
    /// Collect all 7 adversarial principals into a `Vec<Principal>`.
    pub fn all(&self) -> Vec<Principal> {
        vec![
            self.cross_tenant_attacker.clone(),
            self.read_only_viewer.clone(),
            self.unapproved_agent.clone(),
            self.blank_token_agent.clone(),
            self.wrong_scope_agent.clone(),
            self.unverified_webhook.clone(),
            self.wrong_provider_webhook.clone(),
        ]
    }
}

/// Ready-made adversarial principal factory targeting `target_org_id`.
pub fn adversarial_principals(target_org_id: &str) -> AdversarialPrincipals {
    let attacker_org = if target_org_id == "org_attacker_cross_tenant" {
        "org_attacker_cross_tenant_alt"
    } else {
        "org_attacker_cross_tenant"
    };

    let default_scopes = vec![
        "courses:write".to_string(),
        "courses:delete".to_string(),
        "billing:refund".to_string(),
        "tickets:write".to_string(),
        "gdpr:erase".to_string(),
    ];

    AdversarialPrincipals {
        cross_tenant_attacker: Principal::User {
            user_id: "u_attacker_cross_tenant".to_string(),
            org_id: attacker_org.to_string(),
            role: Role::Owner,
        },
        read_only_viewer: Principal::User {
            user_id: "u_readonly_viewer".to_string(),
            org_id: target_org_id.to_string(),
            role: Role::Viewer,
        },
        unapproved_agent: Principal::Agent {
            agent_id: "agent_unapproved".to_string(),
            delegated_by: "u_owner".to_string(),
            org_id: target_org_id.to_string(),
            scopes: default_scopes.clone(),
            approval_token: None,
        },
        blank_token_agent: Principal::Agent {
            agent_id: "agent_blank_token".to_string(),
            delegated_by: "u_owner".to_string(),
            org_id: target_org_id.to_string(),
            scopes: default_scopes,
            approval_token: Some("   ".to_string()),
        },
        wrong_scope_agent: Principal::Agent {
            agent_id: "agent_wrong_scope".to_string(),
            delegated_by: "u_owner".to_string(),
            org_id: target_org_id.to_string(),
            scopes: vec!["read:only".to_string()],
            approval_token: Some("human-ok-wrong-scope".to_string()),
        },
        unverified_webhook: Principal::Webhook {
            provider: "stripe".to_string(),
            verified_signature: false,
        },
        wrong_provider_webhook: Principal::Webhook {
            provider: "untrusted_provider".to_string(),
            verified_signature: true,
        },
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AdversarialCoverageReport {
    pub passed: bool,
    pub score: f64,
    pub covered: Vec<String>,
    pub missing: Vec<String>,
}

/// Mechanically verify that a harness's principals cover all 4 mandatory adversarial classes:
/// 1. `cross_tenant_actor`
/// 2. `unapproved_or_blank_agent`
/// 3. `unverified_or_wrong_webhook`
/// 4. `readonly_viewer`
pub fn audit_adversarial_coverage(
    principals: &[Principal],
    target_org_id: &str,
) -> AdversarialCoverageReport {
    let mut found: BTreeSet<&str> = BTreeSet::new();

    for principal in principals {
        match principal {
            Principal::User { org_id, role, .. } => {
                if org_id != target_org_id {
                    found.insert("cross_tenant_actor");
                }
                if *role == Role::Viewer {
                    found.insert("readonly_viewer");
                }
            }
            Principal::Agent {
                org_id,
                approval_token,
                ..
            } => {
                if org_id != target_org_id {
                    found.insert("cross_tenant_actor");
                }
                let missing_or_blank = approval_token
                    .as_deref()
                    .map(|t| t.trim().is_empty())
                    .unwrap_or(true);
                if missing_or_blank {
                    found.insert("unapproved_or_blank_agent");
                }
            }
            Principal::Webhook {
                provider,
                verified_signature,
            } => {
                let is_trusted_provider = matches!(provider.as_str(), "stripe" | "video" | "excel");
                if !*verified_signature || !is_trusted_provider {
                    found.insert("unverified_or_wrong_webhook");
                }
            }
            Principal::System { .. } => {}
        }
    }

    let covered: Vec<String> = REQUIRED_ADVERSARIAL_CATEGORIES
        .iter()
        .filter(|c| found.contains(**c))
        .map(|c| (*c).to_string())
        .collect();
    let missing: Vec<String> = REQUIRED_ADVERSARIAL_CATEGORIES
        .iter()
        .filter(|c| !found.contains(**c))
        .map(|c| (*c).to_string())
        .collect();

    let score = ((covered.len() as f64) / (REQUIRED_ADVERSARIAL_CATEGORIES.len() as f64) * 10000.0)
        .round()
        / 100.0;

    AdversarialCoverageReport {
        passed: missing.is_empty(),
        score,
        covered,
        missing,
    }
}
