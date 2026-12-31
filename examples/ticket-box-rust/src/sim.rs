use crate::app::app;
use crate::clouds::{mailer::fake::mailer_fake, payments::fake::payments_fake};
use crate::domain::tickets::BoxOffice;
use crate::policy::personas;
use crux::{json, Candidate, Principal, Sim, World};

fn persona(name: &str) -> Principal {
    personas().into_iter().find(|(key, _)| *key == name).map(|(_, who)| who).expect("unknown persona")
}

/// Three more buyers than seats, staff, bots, a viewer and an outsider: everything that can be tried.
fn scenarios(world: &World<BoxOffice>) -> Vec<Candidate> {
    let buyers = [
        ("t1", "b1", "alice@example.com", "tok_visa_1"),
        ("t2", "b2", "bob@example.com", "tok_visa_2"),
        ("t3", "b3", "carol@example.com", "tok_declined"),
        ("t4", "b1", "alice@example.com", "tok_visa_1"),
    ];
    let outsider = Principal::new("user", "mallory").tenant("rival").roles(&["owner"]);
    let mut out = Vec::new();
    for (ticket_id, buyer_id, email, card) in buyers {
        let input = json!({ "ticketId": ticket_id, "buyerId": buyer_id, "buyerEmail": email, "cardToken": card });
        for who in [persona("owner"), persona("seller"), persona("approvedBot"), persona("viewer"), outsider.clone()] {
            out.push(Candidate::new("ticket.reserve", &who).label(format!("reserve {ticket_id}")).input(input.clone()));
        }
    }
    for ticket_id in world.state.tickets.keys() {
        for who in [persona("owner"), persona("approvedBot"), persona("unapprovedBot"), persona("seller")] {
            out.push(Candidate::new("ticket.refund", &who).label(format!("refund {ticket_id}")).input(json!({ "ticketId": ticket_id })));
        }
    }
    for buyer_id in ["b1", "b2"] {
        for who in [persona("owner"), persona("viewer")] {
            out.push(Candidate::new("buyer.erase", &who).label(format!("erase {buyer_id}")).input(json!({ "buyerId": buyer_id })));
        }
    }
    out.push(Candidate::new("system.reconcile", &persona("system")));
    out
}

fn settle(_world: &World<BoxOffice>) -> Vec<Candidate> {
    vec![Candidate::new("system.reconcile", &persona("system"))]
}

pub fn sim() -> Sim<BoxOffice> {
    Sim { app: app(), fakes: vec![("payments", payments_fake()), ("mailer", mailer_fake())], scenarios, settle, environment: |_| vec![] }
}
