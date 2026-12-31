//! The whole application on one page: what exists, who may do what, what must always hold.

use crate::actions::{erase::erase_buyer, payment, reserve::reserve};
use crate::clouds::{mailer::contract::mailer, payments::contract::payments};
use crate::domain::tickets::{empty_box_office, BoxOffice};
use crate::laws::laws;
use crate::policy::{personas, policy};
use crux::{App, Level};

/// The state type, for code that wires the app without touching the logic.
pub use crate::domain::tickets::BoxOffice as State;

pub fn app() -> App<BoxOffice> {
    App {
        name: "ticket-box",
        tenant: "acme",
        init: empty_box_office,
        actions: vec![reserve(), payment::refund(), erase_buyer(), payment::payment_result(), payment::effect_done(), payment::reconcile()],
        policy,
        personas: personas(),
        open: vec![],
        clouds: vec![payments(), mailer()],
        fields: vec![
            ("event", Level::Public),
            ("ticketId", Level::Internal),
            ("buyerId", Level::Internal),
            ("buyerEmail", Level::Pii),
            ("cardToken", Level::Secret),
        ],
        laws: laws(),
        outside: vec![],
    }
}
