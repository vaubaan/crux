//! Default-deny authorization policy for the 4 canonical ticket-box actions.

use crux_rs::types::{PolicyDecision, PolicyEffect, Principal, Role};

pub const TICKET_ACTIONS: &[&str] = &[
    "ticket.reserve",
    "ticket.refund",
    "webhook.payment",
    "gdpr.anonymize",
];

fn permit(reason: &str) -> PolicyDecision {
    PolicyDecision {
        effect: PolicyEffect::Permit,
        reason: reason.to_string(),
    }
}

fn forbid(reason: &str) -> PolicyDecision {
    PolicyDecision {
        effect: PolicyEffect::Forbid,
        reason: reason.to_string(),
    }
}

fn evaluate_reserve(principal: &Principal, target_org_id: &str) -> PolicyDecision {
    match principal {
        Principal::User { org_id, role, .. } => {
            if org_id != target_org_id {
                return forbid("cross_tenant_denied");
            }
            if matches!(role, Role::Owner | Role::Member) {
                permit("user_reserve_ok")
            } else {
                forbid("viewer_cannot_reserve")
            }
        }
        Principal::Agent { org_id, scopes, .. } => {
            if org_id != target_org_id {
                return forbid("cross_tenant_agent_denied");
            }
            if scopes.iter().any(|s| s == "tickets:write") {
                permit("agent_reserve_ok")
            } else {
                forbid("agent_missing_tickets_write")
            }
        }
        _ => forbid("actor_cannot_reserve"),
    }
}

fn evaluate_refund(principal: &Principal, target_org_id: &str) -> PolicyDecision {
    match principal {
        Principal::User { org_id, role, .. } => {
            if org_id != target_org_id {
                return forbid("cross_tenant_denied");
            }
            if *role == Role::Owner {
                permit("owner_refund_ok")
            } else {
                forbid("only_owner_can_refund")
            }
        }
        Principal::Agent {
            org_id,
            scopes,
            approval_token,
            ..
        } => {
            if org_id != target_org_id {
                return forbid("cross_tenant_agent_denied");
            }
            if !scopes.iter().any(|s| s == "billing:refund") {
                return forbid("agent_missing_billing_refund");
            }
            let has_token = approval_token
                .as_deref()
                .map(|t| !t.trim().is_empty())
                .unwrap_or(false);
            if !has_token {
                return forbid("agent_approval_token_required");
            }
            permit("approved_agent_refund_ok")
        }
        _ => forbid("actor_cannot_refund"),
    }
}

fn evaluate_webhook(principal: &Principal) -> PolicyDecision {
    match principal {
        Principal::Webhook {
            provider,
            verified_signature,
        } => {
            if provider != "stripe" {
                return forbid("untrusted_webhook_provider");
            }
            if !*verified_signature {
                return forbid("unverified_webhook_signature");
            }
            permit("verified_stripe_webhook_ok")
        }
        _ => forbid("only_verified_webhook_allowed"),
    }
}

fn evaluate_gdpr(principal: &Principal, target_org_id: &str) -> PolicyDecision {
    match principal {
        Principal::User { org_id, role, .. } => {
            if org_id != target_org_id {
                return forbid("cross_tenant_denied");
            }
            if *role == Role::Owner {
                permit("owner_gdpr_ok")
            } else {
                forbid("only_owner_can_anonymize")
            }
        }
        Principal::System { job } if job == "reconciler" || job == "gdpr_purge" => {
            permit("system_gdpr_ok")
        }
        _ => forbid("actor_cannot_anonymize"),
    }
}

pub fn evaluate_ticket_policy(
    principal: &Principal,
    action: &str,
    target_org_id: &str,
) -> PolicyDecision {
    match action {
        "ticket.reserve" => evaluate_reserve(principal, target_org_id),
        "ticket.refund" => evaluate_refund(principal, target_org_id),
        "webhook.payment" => evaluate_webhook(principal),
        "gdpr.anonymize" => evaluate_gdpr(principal, target_org_id),
        _ => forbid("unknown_action"),
    }
}
