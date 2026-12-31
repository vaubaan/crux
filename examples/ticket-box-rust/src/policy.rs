use crux::{allow, deny, Decision, Principal};

/// The people and programs we reason about. Scenarios and the policy matrix use these names.
pub fn personas() -> Vec<(&'static str, Principal)> {
    let bot = |id: &str, approved: bool| Principal::new("agent", id).tenant("acme").scopes(&["tickets:write", "billing:refund"]).approved(approved);
    vec![
        ("owner", Principal::new("user", "olivia").tenant("acme").roles(&["owner"])),
        ("seller", Principal::new("user", "sam").tenant("acme").roles(&["member"])),
        ("viewer", Principal::new("user", "vic").tenant("acme").roles(&["viewer"])),
        ("approvedBot", bot("bot-ok", true)),
        ("unapprovedBot", bot("bot-rogue", false)),
        ("system", Principal::new("system", "reconciler")),
    ]
}

/// Default deny. Cross-tenant, anonymous and unverified-webhook callers never reach this function.
pub fn policy(who: &Principal, action: &str, _tenant: &str) -> Decision {
    let kind = who.kind.as_str();
    match action {
        "ticket.reserve" => {
            if kind == "user" && (who.has_role("owner") || who.has_role("member")) {
                return allow("staff");
            }
            if kind == "agent" && who.has_scope("tickets:write") {
                return allow("agent_with_scope");
            }
            deny("not_staff")
        }
        "ticket.refund" => {
            if kind == "user" && who.has_role("owner") {
                return allow("owner");
            }
            if kind == "agent" && who.has_scope("billing:refund") && who.approved == Some(true) {
                return allow("approved_agent");
            }
            deny("refund_needs_owner_or_approved_agent")
        }
        "buyer.erase" => {
            if kind == "user" && who.has_role("owner") {
                allow("owner")
            } else {
                deny("owner_only")
            }
        }
        "payment.result" | "effect.done" | "system.reconcile" => {
            if kind == "system" {
                allow("system")
            } else {
                deny("system_only")
            }
        }
        _ => deny("unknown_action"),
    }
}
