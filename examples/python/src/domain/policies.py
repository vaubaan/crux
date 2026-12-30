"""Default-deny authorization policy for the 4 canonical ticket-box actions."""

from __future__ import annotations

from crux_py.core_types import PolicyDecision, Principal

TICKET_ACTIONS: tuple[str, ...] = (
    "ticket.reserve",
    "ticket.refund",
    "webhook.payment",
    "gdpr.anonymize",
)


def _permit(reason: str) -> PolicyDecision:
    return PolicyDecision("permit", reason)


def _forbid(reason: str) -> PolicyDecision:
    return PolicyDecision("forbid", reason)


def _evaluate_reserve(principal: Principal, target_org_id: str) -> PolicyDecision:
    if principal.actor == "user":
        if principal.org_id != target_org_id:
            return _forbid("cross_tenant_denied")
        if principal.role in {"owner", "member"}:
            return _permit("user_reserve_ok")
        return _forbid("viewer_cannot_reserve")
    if principal.actor == "agent":
        if principal.org_id != target_org_id:
            return _forbid("cross_tenant_agent_denied")
        if "tickets:write" in principal.scopes:
            return _permit("agent_reserve_ok")
        return _forbid("agent_missing_tickets_write")
    return _forbid("actor_cannot_reserve")


def _evaluate_refund(principal: Principal, target_org_id: str) -> PolicyDecision:
    if principal.actor == "user":
        if principal.org_id != target_org_id:
            return _forbid("cross_tenant_denied")
        return _permit("owner_refund_ok") if principal.role == "owner" else _forbid("only_owner_can_refund")
    if principal.actor == "agent":
        if principal.org_id != target_org_id:
            return _forbid("cross_tenant_agent_denied")
        if "billing:refund" not in principal.scopes:
            return _forbid("agent_missing_billing_refund")
        if not principal.approval_token or not principal.approval_token.strip():
            return _forbid("agent_approval_token_required")
        return _permit("approved_agent_refund_ok")
    return _forbid("actor_cannot_refund")


def _evaluate_webhook(principal: Principal) -> PolicyDecision:
    if principal.actor != "webhook":
        return _forbid("only_verified_webhook_allowed")
    if principal.provider != "stripe":
        return _forbid("untrusted_webhook_provider")
    if not principal.verified_signature:
        return _forbid("unverified_webhook_signature")
    return _permit("verified_stripe_webhook_ok")


def _evaluate_gdpr(principal: Principal, target_org_id: str) -> PolicyDecision:
    if principal.actor == "user":
        if principal.org_id != target_org_id:
            return _forbid("cross_tenant_denied")
        return _permit("owner_gdpr_ok") if principal.role == "owner" else _forbid("only_owner_can_anonymize")
    if principal.actor == "system" and principal.job in {"reconciler", "gdpr_purge"}:
        return _permit("system_gdpr_ok")
    return _forbid("actor_cannot_anonymize")


def evaluate_ticket_policy(principal: Principal, action: str, target_org_id: str) -> PolicyDecision:
    if action == "ticket.reserve":
        return _evaluate_reserve(principal, target_org_id)
    if action == "ticket.refund":
        return _evaluate_refund(principal, target_org_id)
    if action == "webhook.payment":
        return _evaluate_webhook(principal)
    if action == "gdpr.anonymize":
        return _evaluate_gdpr(principal, target_org_id)
    return _forbid("unknown_action")
