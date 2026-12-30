//! Pure Box Office domain types & helpers (ARCH-003/004/005 clean).

use std::collections::{BTreeMap, BTreeSet};

use crux_rs::types::PendingObligation;

use crate::clouds::notifications::contract::NotificationsLedger;
use crate::clouds::payments::contract::PaymentsLedger;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketStatus {
    Pending,
    Confirmed,
    Refunded,
    Released,
}

impl TicketStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Confirmed => "confirmed",
            Self::Refunded => "refunded",
            Self::Released => "released",
        }
    }
}

#[derive(Debug, Clone)]
pub struct BoxOfficeEvent {
    pub event_id: String,
    pub capacity: usize,
    pub price_cents: u64,
    pub org_id: String,
}

impl Default for BoxOfficeEvent {
    fn default() -> Self {
        Self {
            event_id: "event_1".to_string(),
            capacity: 2,
            price_cents: 5000,
            org_id: "orgA".to_string(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Ticket {
    pub ticket_id: String,
    pub event_id: String,
    pub buyer_id: String,
    pub buyer_email: Option<String>,
    pub org_id: String,
    pub status: TicketStatus,
}

#[derive(Debug, Clone)]
pub struct TelemetryRecord {
    pub event: String,
    pub payload: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default)]
pub struct TicketWorld {
    pub event: BoxOfficeEvent,
    pub tickets: BTreeMap<String, Ticket>,
    pub anonymized_buyers: BTreeSet<String>,
    pub processed_webhooks: BTreeSet<String>,
    pub obligations: Vec<PendingObligation>,
    pub payments: PaymentsLedger,
    pub notifications: NotificationsLedger,
    pub telemetry: Vec<TelemetryRecord>,
    pub security_violations: Vec<String>,
    pub known_sensitive_values: Vec<String>,
    pub step_counter: usize,
}

pub fn is_active_ticket(ticket: &Ticket) -> bool {
    matches!(
        ticket.status,
        TicketStatus::Pending | TicketStatus::Confirmed
    )
}

pub fn count_active_tickets(world: &TicketWorld) -> usize {
    world
        .tickets
        .values()
        .filter(|t| is_active_ticket(t))
        .count()
}
