from crux import allow, deny

# The people and programs we reason about. Scenarios and the policy matrix use these names.
personas = {
    "owner": {"kind": "user", "id": "olivia", "tenant": "acme", "roles": ["owner"]},
    "seller": {"kind": "user", "id": "sam", "tenant": "acme", "roles": ["member"]},
    "viewer": {"kind": "user", "id": "vic", "tenant": "acme", "roles": ["viewer"]},
    "approvedBot": {"kind": "agent", "id": "bot-ok", "tenant": "acme", "scopes": ["tickets:write", "billing:refund"], "approved": True},
    "unapprovedBot": {"kind": "agent", "id": "bot-rogue", "tenant": "acme", "scopes": ["tickets:write", "billing:refund"], "approved": False},
    "system": {"kind": "system", "id": "reconciler"},
}


def has(who, key, value):
    return value in (who.get(key) or [])


def policy(who, action, tenant):
    """Default deny. Cross-tenant, anonymous and unverified-webhook callers never reach this function."""
    kind = who["kind"]
    if action == "ticket.reserve":
        if kind == "user" and (has(who, "roles", "owner") or has(who, "roles", "member")):
            return allow("staff")
        if kind == "agent" and has(who, "scopes", "tickets:write"):
            return allow("agent_with_scope")
        return deny("not_staff")
    if action == "ticket.refund":
        if kind == "user" and has(who, "roles", "owner"):
            return allow("owner")
        if kind == "agent" and has(who, "scopes", "billing:refund") and who.get("approved") is True:
            return allow("approved_agent")
        return deny("refund_needs_owner_or_approved_agent")
    if action == "buyer.erase":
        return allow("owner") if kind == "user" and has(who, "roles", "owner") else deny("owner_only")
    if action in ("payment.result", "effect.done", "system.reconcile"):
        return allow("system") if kind == "system" else deny("system_only")
    return deny("unknown_action")
