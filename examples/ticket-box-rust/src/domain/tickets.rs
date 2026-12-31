//! The whole state of the box office. It serializes to plain JSON, nothing else.

use crux::Effect;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Pending,
    Confirmed,
    Released,
    Refunding,
    Refunded,
}

impl Status {
    pub fn name(self) -> &'static str {
        match self {
            Status::Pending => "pending",
            Status::Confirmed => "confirmed",
            Status::Released => "released",
            Status::Refunding => "refunding",
            Status::Refunded => "refunded",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub id: String,
    pub buyer_id: String,
    /// Removed when the buyer asks to be forgotten.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub buyer_email: Option<String>,
    pub status: Status,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoxOffice {
    pub capacity: usize,
    pub price_cents: u64,
    pub tickets: IndexMap<String, Ticket>,
    pub forgotten_buyers: Vec<String>,
    /// Requests we sent and have no answer for yet. The reconciler sends them again.
    pub outbox: IndexMap<String, Effect>,
}

pub fn empty_box_office() -> BoxOffice {
    BoxOffice { capacity: 2, price_cents: 4500, tickets: IndexMap::new(), forgotten_buyers: Vec::new(), outbox: IndexMap::new() }
}

/// A ticket holds a seat while it is pending, confirmed, or being refunded.
pub fn holds_seat(ticket: &Ticket) -> bool {
    ticket.status == Status::Pending || ticket.status == Status::Confirmed || ticket.status == Status::Refunding
}

pub fn seats_taken(office: &BoxOffice) -> usize {
    office.tickets.values().filter(|ticket| holds_seat(ticket)).count()
}

/// Remembers a request until its answer arrives, and returns it ready to be emitted.
pub fn post(office: &mut BoxOffice, effect: Effect) -> Effect {
    office.outbox.insert(effect.key.clone(), effect.clone());
    effect
}

/// The answer arrived: nothing left to retry for this key.
pub fn acknowledge(office: &mut BoxOffice, key: &str) {
    office.outbox.shift_remove(key);
}

/// "charge:t1" -> "t1"
pub fn ticket_id_of(key: &str) -> &str {
    match key.find(':') {
        Some(index) => &key[index + 1..],
        None => key,
    }
}
