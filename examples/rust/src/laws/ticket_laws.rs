//! Four plain-English laws for ticket-box (strict ARCH-009: <=12 lines, depth <=1, zero regexes).

use std::collections::BTreeMap;

use crux_rs::types::{DataClassification, LawDefinition, LawKind, ObligationStatus};

use crate::clouds::notifications::contract::FIELD_CLASSIFICATIONS as NOTIF_FIELDS;
use crate::clouds::payments::contract::ChargeStatus;
use crate::domain::box_office::{
    count_active_tickets, is_active_ticket, Ticket, TicketStatus, TicketWorld,
};

fn is_allowed_field(key: &str) -> bool {
    NOTIF_FIELDS.iter().any(|(k, cls)| {
        *k == key
            && matches!(
                cls,
                DataClassification::Public | DataClassification::Internal
            )
    })
}

fn contains_sensitive_value(value: &str, sensitive: &[String]) -> bool {
    sensitive
        .iter()
        .any(|s| !s.is_empty() && value.contains(s.as_str()))
}

fn find_payload_leak(payload: &BTreeMap<String, String>, sensitive: &[String]) -> Option<String> {
    if let Some(bad_key) = payload.keys().find(|k| !is_allowed_field(k)) {
        return Some(format!("Disallowed key \"{bad_key}\" leaked"));
    }
    payload
        .iter()
        .find(|(_, v)| contains_sensitive_value(v, sensitive))
        .map(|(k, _)| format!("Sensitive value leaked in \"{k}\""))
}

fn is_charge_paid(world: &TicketWorld, ticket_id: &str) -> bool {
    world
        .payments
        .charges
        .get(ticket_id)
        .is_some_and(|c| c.status == ChargeStatus::Paid)
}

fn is_inactive_status(status: TicketStatus) -> bool {
    matches!(status, TicketStatus::Refunded | TicketStatus::Released)
}

fn check_ticket_settlement(ticket: &Ticket, world: &TicketWorld) -> Option<String> {
    let id = &ticket.ticket_id;
    let is_paid = is_charge_paid(world, id);
    if ticket.status == TicketStatus::Confirmed && !is_paid {
        return Some(format!("Confirmed ticket {id} lacks a paid charge"));
    }
    if is_inactive_status(ticket.status) && (is_active_ticket(ticket) || is_paid) {
        return Some(format!(
            "Inactive ticket {id} still holds a seat or paid charge"
        ));
    }
    None
}

fn find_erased_buyer_email(world: &TicketWorld) -> Option<String> {
    let erased = &world.anonymized_buyers;
    world
        .tickets
        .values()
        .find(|t| erased.contains(&t.buyer_id) && t.buyer_email.is_some())
        .map(|t| format!("GDPR: erased buyer {} still has buyerEmail", t.buyer_id))
}

fn find_erased_buyer_notif(world: &TicketWorld) -> Option<String> {
    let erased = &world.anonymized_buyers;
    let leak = world
        .notifications
        .events
        .iter()
        .find(|e| erased.contains(&e.buyer_id))?;
    Some(format!(
        "GDPR: erased buyer {} still has notification event",
        leak.buyer_id
    ))
}

fn check_anonymized_buyers(world: &TicketWorld) -> Option<String> {
    find_erased_buyer_email(world).or_else(|| find_erased_buyer_notif(world))
}

pub fn check_no_overselling(world: &TicketWorld) -> Result<(), String> {
    let active = count_active_tickets(world);
    if active > world.event.capacity {
        return Err(format!(
            "Oversold: {active} active tickets > capacity {}",
            world.event.capacity
        ));
    }
    Ok(())
}

pub fn check_paid_or_released(world: &TicketWorld) -> Result<(), String> {
    let pending = world
        .obligations
        .iter()
        .filter(|o| o.status == ObligationStatus::Pending)
        .count();
    if pending > 0 {
        return Err(format!("Liveness: {pending} pending obligation(s) remain"));
    }
    match world
        .tickets
        .values()
        .find_map(|t| check_ticket_settlement(t, world))
    {
        Some(err) => Err(err),
        None => Ok(()),
    }
}

pub fn check_tenant_and_agent_isolation(world: &TicketWorld) -> Result<(), String> {
    if let Some(v) = world.security_violations.first() {
        return Err(format!("Security violation: {v}"));
    }
    match world
        .tickets
        .values()
        .find(|t| t.org_id != world.event.org_id)
    {
        Some(t) => Err(format!(
            "Cross-tenant ticket {} belongs to {}",
            t.ticket_id, t.org_id
        )),
        None => Ok(()),
    }
}

pub fn check_zero_pii_or_secret_leak(world: &TicketWorld) -> Result<(), String> {
    let notif = world
        .notifications
        .events
        .iter()
        .find_map(|e| find_payload_leak(&e.payload, &world.known_sensitive_values));
    if let Some(err) = notif {
        return Err(format!("Notification leak: {err}"));
    }
    let tel = world
        .telemetry
        .iter()
        .find_map(|r| find_payload_leak(&r.payload, &world.known_sensitive_values));
    if let Some(err) = tel {
        return Err(format!("Telemetry leak: {err}"));
    }
    check_anonymized_buyers(world).map_or(Ok(()), Err)
}

pub static TICKET_LAWS: &[LawDefinition<TicketWorld>] = &[
    LawDefinition {
        name: "law_no_overselling",
        kind: LawKind::Safety,
        description: "Active tickets (pending + confirmed) never exceed event capacity.",
        check: check_no_overselling,
    },
    LawDefinition {
        name: "law_paid_or_released",
        kind: LawKind::Liveness,
        description: concat!(
            "Once settled, zero pending obligations remain, confirmed tickets are paid, ",
            "and refunded/released tickets hold no seat."
        ),
        check: check_paid_or_released,
    },
    LawDefinition {
        name: "law_tenant_and_agent_isolation",
        kind: LawKind::Security,
        description: concat!(
            "Zero unauthorized mutations occur and every ticket belongs to its declared ",
            "tenant (orgA)."
        ),
        check: check_tenant_and_agent_isolation,
    },
    LawDefinition {
        name: "law_zero_pii_or_secret_leak",
        kind: LawKind::Gdpr,
        description: concat!(
            "Zero buyerEmail or webhookSecret keys/values leak to notifications or telemetry, ",
            "and anonymized buyers are erased everywhere."
        ),
        check: check_zero_pii_or_secret_leak,
    },
];
