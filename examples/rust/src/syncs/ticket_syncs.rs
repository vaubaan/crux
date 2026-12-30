//! Pure state transitions & typed effects for ticket-box (ARCH-003/004/005 clean).

use std::collections::BTreeMap;

use crux_rs::runtime::{SyncSpec, SyncStepResult};
use crux_rs::types::{Effect, ExecutionContext};

use crate::clouds::notifications::contract::FIELD_CLASSIFICATIONS as NOTIF_FIELDS;
use crate::domain::box_office::{
    count_active_tickets, TelemetryRecord, Ticket, TicketStatus, TicketWorld,
};
use crate::platform::telemetry::allowlisted_payload;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketVariant {
    Clean,
    BuggyOversell,
    BuggyLeak,
    Refactored,
}

fn critical(
    obligation_id: String,
    idempotency_key: String,
    cloud: &str,
    command: &str,
    payload: BTreeMap<String, String>,
) -> Effect {
    Effect::Critical {
        obligation_id,
        idempotency_key,
        cloud: cloud.to_string(),
        command: command.to_string(),
        payload,
        version: "v1".to_string(),
    }
}

fn run_reserve(
    mut world: TicketWorld,
    payload: &BTreeMap<String, String>,
    ctx: &ExecutionContext,
    variant: TicketVariant,
) -> SyncStepResult<TicketWorld> {
    world.step_counter += 1;
    let ticket_id = payload
        .get("ticketId")
        .cloned()
        .unwrap_or_else(|| "t1".to_string());
    let buyer_id = payload
        .get("buyerId")
        .cloned()
        .unwrap_or_else(|| "buyer_1".to_string());
    let buyer_email = payload
        .get("buyerEmail")
        .cloned()
        .unwrap_or_else(|| "alice@example.com".to_string());
    let org_id = payload
        .get("orgId")
        .cloned()
        .unwrap_or_else(|| world.event.org_id.clone());

    if world.anonymized_buyers.contains(&buyer_id) {
        return SyncStepResult {
            status: "denied",
            reason: "buyer_anonymized".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }
    if world.tickets.contains_key(&ticket_id) {
        return SyncStepResult {
            status: "deduped",
            reason: "ticket_already_exists".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }
    if variant != TicketVariant::BuggyOversell
        && count_active_tickets(&world) >= world.event.capacity
    {
        return SyncStepResult {
            status: "denied",
            reason: "event_sold_out".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }

    world.tickets.insert(
        ticket_id.clone(),
        Ticket {
            ticket_id: ticket_id.clone(),
            event_id: world.event.event_id.clone(),
            buyer_id: buyer_id.clone(),
            buyer_email: Some(buyer_email.clone()),
            org_id: org_id.clone(),
            status: TicketStatus::Pending,
        },
    );

    let mut charge_payload = BTreeMap::new();
    charge_payload.insert("chargeId".to_string(), format!("chg_{ticket_id}"));
    charge_payload.insert("ticketId".to_string(), ticket_id.clone());
    charge_payload.insert("buyerId".to_string(), buyer_id);
    charge_payload.insert("orgId".to_string(), org_id.clone());
    charge_payload.insert(
        "amountCents".to_string(),
        world.event.price_cents.to_string(),
    );

    let charge_eff = critical(
        format!("ob_charge_{ticket_id}"),
        format!("charge:{ticket_id}"),
        "payments",
        "createCharge",
        charge_payload,
    );

    let mut raw_ev = BTreeMap::new();
    raw_ev.insert("event".to_string(), "ticket.reserved".to_string());
    raw_ev.insert("ticketId".to_string(), ticket_id);
    raw_ev.insert("orgId".to_string(), org_id);
    raw_ev.insert("buyerEmail".to_string(), buyer_email);

    let event_payload = if variant == TicketVariant::BuggyLeak {
        let secret_val = world
            .known_sensitive_values
            .first()
            .cloned()
            .unwrap_or_else(|| "whsec_leaked".to_string());
        raw_ev.insert("webhookSecret".to_string(), secret_val);
        raw_ev
    } else {
        allowlisted_payload(&raw_ev, NOTIF_FIELDS)
    };

    world.telemetry.push(TelemetryRecord {
        event: "ticket.reserved".to_string(),
        payload: event_payload.clone(),
    });

    let mut effects = vec![charge_eff];
    if ctx.consent_flags.analytics || variant == TicketVariant::BuggyLeak {
        effects.push(Effect::Sink {
            cloud: "notifications".to_string(),
            event: "ticket.reserved".to_string(),
            payload: event_payload,
            requires_consent: true,
        });
    }

    SyncStepResult {
        status: "applied",
        reason: "ticket_reserved".to_string(),
        next_state: world,
        effects,
        telemetry: Vec::new(),
    }
}

fn run_refund(
    mut world: TicketWorld,
    payload: &BTreeMap<String, String>,
    ctx: &ExecutionContext,
) -> SyncStepResult<TicketWorld> {
    world.step_counter += 1;
    let ticket_id = payload
        .get("ticketId")
        .cloned()
        .unwrap_or_else(|| "t1".to_string());
    let org_id = payload
        .get("orgId")
        .cloned()
        .unwrap_or_else(|| world.event.org_id.clone());

    let Some(ticket) = world.tickets.get_mut(&ticket_id) else {
        return SyncStepResult {
            status: "denied",
            reason: "ticket_not_found".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    };
    if ticket.status == TicketStatus::Refunded {
        return SyncStepResult {
            status: "deduped",
            reason: "already_refunded".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }
    if ticket.status == TicketStatus::Released {
        return SyncStepResult {
            status: "denied",
            reason: "ticket_released".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }

    ticket.status = TicketStatus::Refunded;
    let buyer_id = ticket.buyer_id.clone();

    let mut refund_payload = BTreeMap::new();
    refund_payload.insert("chargeId".to_string(), format!("chg_{ticket_id}"));
    refund_payload.insert("ticketId".to_string(), ticket_id.clone());
    refund_payload.insert("buyerId".to_string(), buyer_id.clone());
    refund_payload.insert("orgId".to_string(), org_id.clone());

    let refund_eff = critical(
        format!("ob_refund_{ticket_id}"),
        format!("refund:{ticket_id}"),
        "payments",
        "refundCharge",
        refund_payload,
    );

    let mut raw_ev = BTreeMap::new();
    raw_ev.insert("event".to_string(), "ticket.refunded".to_string());
    raw_ev.insert("ticketId".to_string(), ticket_id);
    raw_ev.insert("orgId".to_string(), org_id);
    let safe_payload = allowlisted_payload(&raw_ev, NOTIF_FIELDS);

    world.telemetry.push(TelemetryRecord {
        event: "ticket.refunded".to_string(),
        payload: safe_payload.clone(),
    });

    let mut effects = vec![refund_eff];
    if ctx.consent_flags.analytics && !world.anonymized_buyers.contains(&buyer_id) {
        effects.push(Effect::Sink {
            cloud: "notifications".to_string(),
            event: "ticket.refunded".to_string(),
            payload: safe_payload,
            requires_consent: true,
        });
    }

    SyncStepResult {
        status: "applied",
        reason: "ticket_refunded".to_string(),
        next_state: world,
        effects,
        telemetry: Vec::new(),
    }
}

fn run_payment_webhook(
    mut world: TicketWorld,
    payload: &BTreeMap<String, String>,
) -> SyncStepResult<TicketWorld> {
    world.step_counter += 1;
    let event_id = payload
        .get("eventId")
        .cloned()
        .unwrap_or_else(|| format!("evt_{}", world.step_counter));
    let ticket_id = payload
        .get("ticketId")
        .cloned()
        .unwrap_or_else(|| "t1".to_string());
    let failed = payload.get("outcome").map(String::as_str) == Some("failed");

    if world.processed_webhooks.contains(&event_id) {
        return SyncStepResult {
            status: "deduped",
            reason: "duplicate_webhook_event".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }
    let Some(ticket) = world.tickets.get_mut(&ticket_id) else {
        return SyncStepResult {
            status: "denied",
            reason: "ticket_not_found".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    };

    world.processed_webhooks.insert(event_id);
    if !failed {
        if ticket.status == TicketStatus::Refunded {
            return SyncStepResult {
                status: "deduped",
                reason: "ignored_late_success_after_refund".to_string(),
                next_state: world,
                effects: Vec::new(),
                telemetry: Vec::new(),
            };
        }
        if ticket.status == TicketStatus::Released {
            return SyncStepResult {
                status: "deduped",
                reason: "ignored_late_success_after_release".to_string(),
                next_state: world,
                effects: Vec::new(),
                telemetry: Vec::new(),
            };
        }
        ticket.status = TicketStatus::Confirmed;
        return SyncStepResult {
            status: "applied",
            reason: "ticket_confirmed".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }

    if ticket.status == TicketStatus::Refunded {
        return SyncStepResult {
            status: "deduped",
            reason: "already_refunded".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }
    ticket.status = TicketStatus::Released;
    SyncStepResult {
        status: "applied",
        reason: "seat_released".to_string(),
        next_state: world,
        effects: Vec::new(),
        telemetry: Vec::new(),
    }
}

fn run_gdpr_anonymize(
    mut world: TicketWorld,
    payload: &BTreeMap<String, String>,
) -> SyncStepResult<TicketWorld> {
    world.step_counter += 1;
    let buyer_id = payload
        .get("buyerId")
        .cloned()
        .unwrap_or_else(|| "buyer_1".to_string());
    let org_id = payload
        .get("orgId")
        .cloned()
        .unwrap_or_else(|| world.event.org_id.clone());

    if world.anonymized_buyers.contains(&buyer_id) {
        return SyncStepResult {
            status: "deduped",
            reason: "buyer_already_anonymized".to_string(),
            next_state: world,
            effects: Vec::new(),
            telemetry: Vec::new(),
        };
    }
    world.anonymized_buyers.insert(buyer_id.clone());
    for ticket in world.tickets.values_mut() {
        if ticket.buyer_id == buyer_id {
            ticket.buyer_email = None;
        }
    }

    let mut req = BTreeMap::new();
    req.insert("buyerId".to_string(), buyer_id.clone());
    req.insert("orgId".to_string(), org_id);

    let effects = vec![
        critical(
            format!("ob_anon_pay_{buyer_id}"),
            format!("anon_pay:{buyer_id}"),
            "payments",
            "anonymizeBuyer",
            req.clone(),
        ),
        critical(
            format!("ob_purge_notif_{buyer_id}"),
            format!("purge_notif:{buyer_id}"),
            "notifications",
            "purgeSubject",
            req,
        ),
    ];

    SyncStepResult {
        status: "applied",
        reason: "buyer_anonymized".to_string(),
        next_state: world,
        effects,
        telemetry: Vec::new(),
    }
}

pub fn build_ticket_syncs(variant: TicketVariant) -> Vec<SyncSpec<TicketWorld>> {
    let reserve_variant = if variant == TicketVariant::Refactored {
        TicketVariant::Clean
    } else {
        variant
    };
    vec![
        SyncSpec {
            action: "ticket.reserve",
            description: "Reserve a seat within event capacity and open createCharge obligation",
            run: Box::new(move |w, p, c| run_reserve(w, p, c, reserve_variant)),
        },
        SyncSpec {
            action: "ticket.refund",
            description: "Refund a ticket, release its seat, and open refundCharge obligation",
            run: Box::new(run_refund),
        },
        SyncSpec {
            action: "webhook.payment",
            description:
                "Idempotently confirm paid tickets or release failed seats from Stripe webhook",
            run: Box::new(|w, p, _| run_payment_webhook(w, p)),
        },
        SyncSpec {
            action: "gdpr.anonymize",
            description:
                "Erase buyer PII locally and fan out anonymizeBuyer + purgeSubject obligations",
            run: Box::new(|w, p, _| run_gdpr_anonymize(w, p)),
        },
    ]
}
