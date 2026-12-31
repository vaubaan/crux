//! What must always be true. Each law is one plain sentence and a short check.

use crate::clouds::{mailer::contract::MailerCloud, payments::contract::PaymentsCloud};
use crate::domain::tickets::{BoxOffice, Status};
use crux::{Law, When, World};

type Office = World<BoxOffice>;

// Written here, not imported from the domain: a law that reused the code it checks would
// change with it, and a defect there would go unnoticed.
fn held(world: &Office) -> usize {
    world.state.tickets.values().filter(|ticket| matches!(ticket.status, Status::Pending | Status::Confirmed | Status::Refunding)).count()
}

fn no_overselling(world: &Office) -> Result<(), String> {
    let capacity = world.state.capacity;
    if held(world) <= capacity {
        return Ok(());
    }
    Err(format!("{} seats held for a capacity of {capacity}", held(world)))
}

fn charged_at_most_once(world: &Office) -> Result<(), String> {
    let payments: PaymentsCloud = world.cloud("payments");
    match payments.captures.iter().find(|(_, count)| **count > 1) {
        Some((ticket_id, count)) => Err(format!("ticket {ticket_id} was charged {count} times")),
        None => Ok(()),
    }
}

fn unapproved_agents_cannot_refund(world: &Office) -> Result<(), String> {
    let Some(last) = &world.last else { return Ok(()) };
    if last.action != "ticket.refund" || last.who.kind != "agent" {
        return Ok(());
    }
    if last.who.approved == Some(true) || last.denied {
        return Ok(());
    }
    Err(format!("unapproved agent {} was not denied", last.who.id))
}

fn viewers_change_nothing(world: &Office) -> Result<(), String> {
    let Some(last) = &world.last else { return Ok(()) };
    let is_viewer = last.who.kind == "user" && last.who.has_role("viewer");
    if !is_viewer || !last.changed {
        return Ok(());
    }
    Err(format!("viewer {} changed the state with {}", last.who.id, last.action))
}

fn answers_are_truthful(world: &Office) -> Result<(), String> {
    let Some(last) = &world.last else { return Ok(()) };
    if last.denied {
        return Ok(());
    }
    let state = &world.state;
    let ticket = last.input["ticketId"].as_str().and_then(|id| state.tickets.get(id));
    let buyer = last.input["buyerId"].as_str().unwrap_or("");
    let lie = match last.outcome.as_str() {
        "sold_out" if held(world) < state.capacity => "answered \"sold out\" with seats left",
        "duplicate" if ticket.is_none() => "answered \"duplicate\" for a ticket that does not exist",
        "reserved" if ticket.is_none() => "answered \"reserved\" without creating the ticket",
        "not_refundable" if ticket.is_some_and(|t| t.status == Status::Confirmed) => "refused to refund a confirmed ticket",
        "erased" if !state.forgotten_buyers.iter().any(|id| id == buyer) => "answered \"erased\" without recording the request",
        _ => return Ok(()),
    };
    Err(lie.to_string())
}

/// A law on what may never change compares the state before the step with the state after.
fn tickets_are_kept(world: &Office) -> Result<(), String> {
    let Some(prev) = &world.prev else { return Ok(()) };
    for (id, before) in &prev.tickets {
        let Some(after) = world.state.tickets.get(id) else {
            let action = world.last.as_ref().map_or("?", |last| last.action.as_str());
            return Err(format!("ticket {id} disappeared after {action}"));
        };
        if before.status == Status::Refunded && after.status != Status::Refunded {
            return Err(format!("refunded ticket {id} became {}", after.status.name()));
        }
    }
    Ok(())
}

fn nothing_left_hanging(world: &Office) -> Result<(), String> {
    let stuck = world.state.tickets.values().find(|t| t.status == Status::Pending || t.status == Status::Refunding);
    if let Some(ticket) = stuck {
        return Err(format!("ticket {} is still {}", ticket.id, ticket.status.name()));
    }
    match world.state.outbox.keys().next() {
        Some(key) => Err(format!("request {key} never got an answer")),
        None => Ok(()),
    }
}

fn money_matches_tickets(world: &Office) -> Result<(), String> {
    let payments: PaymentsCloud = world.cloud("payments");
    for ticket in world.state.tickets.values() {
        let charge = payments.charges.get(&ticket.id).map(|charge| charge.status.as_str()).unwrap_or("none");
        let ok = match ticket.status {
            Status::Confirmed => charge == "paid",
            Status::Refunded => charge == "refunded",
            _ => charge == "none" || charge == "declined",
        };
        if !ok {
            return Err(format!("ticket {} is {} but its charge is {charge}", ticket.id, ticket.status.name()));
        }
    }
    Ok(())
}

fn confirmed_buyers_are_told(world: &Office) -> Result<(), String> {
    let mailer: MailerCloud = world.cloud("mailer");
    let silent = world.state.tickets.values().find(|t| {
        let paid = matches!(t.status, Status::Confirmed | Status::Refunding | Status::Refunded);
        paid && t.buyer_email.is_some() && !mailer.sent.iter().any(|mail| mail.ticket_id == t.id)
    });
    match silent {
        Some(ticket) => Err(format!("ticket {} was confirmed without an e-mail", ticket.id)),
        None => Ok(()),
    }
}

fn forgotten_means_forgotten(world: &Office) -> Result<(), String> {
    let mailer: MailerCloud = world.cloud("mailer");
    for buyer_id in &world.state.forgotten_buyers {
        if world.state.tickets.values().any(|t| t.buyer_id == *buyer_id && t.buyer_email.is_some()) {
            return Err(format!("ticket still holds the e-mail of {buyer_id}"));
        }
        if mailer.sent.iter().any(|mail| mail.buyer_id == *buyer_id) {
            return Err(format!("mailer still holds mail for {buyer_id}"));
        }
        let queued = world.state.outbox.values().any(|e| e.cloud == "mailer" && e.op == "send" && e.input.get("buyerId").and_then(|v| v.as_str()) == Some(buyer_id.as_str()));
        if queued {
            return Err(format!("a mail for {buyer_id} is still queued"));
        }
    }
    Ok(())
}

pub fn laws() -> Vec<Law<BoxOffice>> {
    let law = |id, statement, when, check| Law { id, statement, when, check };
    vec![
        law("no-overselling", "We never hold more seats than the venue has.", When::Always, no_overselling),
        law("charged-at-most-once", "A buyer is never charged twice for the same ticket.", When::Always, charged_at_most_once),
        law("unapproved-agents-cannot-refund", "An agent that no human approved never starts a refund.", When::Always, unapproved_agents_cannot_refund),
        law("viewers-change-nothing", "A viewer can look but never changes anything.", When::Always, viewers_change_nothing),
        law(
            "answers-are-truthful",
            "What we answer is true: \"sold out\" only when full, \"reserved\" only with a ticket, \"not refundable\" only when it is not.",
            When::Always,
            answers_are_truthful,
        ),
        law("tickets-are-kept", "A ticket, once created, is never lost, and a refunded ticket stays refunded.", When::Always, tickets_are_kept),
        law(
            "nothing-left-hanging",
            "Once things calm down, no ticket is waiting on a payment and no request is waiting for an answer.",
            When::Settled,
            nothing_left_hanging,
        ),
        law(
            "money-matches-tickets",
            "Once things calm down, we hold money exactly for confirmed tickets, and refunded tickets got their money back.",
            When::Settled,
            money_matches_tickets,
        ),
        law(
            "confirmed-buyers-are-told",
            "Once things calm down, every confirmed ticket with a known e-mail has received its confirmation.",
            When::Settled,
            confirmed_buyers_are_told,
        ),
        law(
            "forgotten-means-forgotten",
            "After an erasure request, the buyer e-mail exists nowhere: not on tickets, not at the mailer.",
            When::Settled,
            forgotten_means_forgotten,
        ),
    ]
}
