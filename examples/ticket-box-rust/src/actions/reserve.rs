use crate::domain::tickets::{acknowledge, post, seats_taken, BoxOffice, Status, Ticket};
use crux::{json, Action, Ctx, Effect, Step, Value};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReserveInput {
    ticket_id: String,
    buyer_id: String,
    buyer_email: String,
    card_token: String,
}

/// Holds a seat and asks the payment provider to charge the buyer.
pub fn reserve() -> Action<BoxOffice> {
    Action { name: "ticket.reserve", about: "Reserve a seat and start the payment", run }
}

fn run(mut office: BoxOffice, input: Value, _ctx: &Ctx) -> Step<BoxOffice> {
    let Ok(input) = serde_json::from_value::<ReserveInput>(input) else {
        return Step::new(office, "invalid_input");
    };
    if office.tickets.contains_key(&input.ticket_id) {
        return Step::new(office, "duplicate");
    }
    if seats_taken(&office) >= office.capacity {
        return Step::new(office, "sold_out");
    }
    office.tickets.insert(
        input.ticket_id.clone(),
        Ticket { id: input.ticket_id.clone(), buyer_id: input.buyer_id.clone(), buyer_email: Some(input.buyer_email.clone()), status: Status::Pending },
    );
    // Buying again is a new relationship: an earlier erasure no longer applies, and an
    // erasure request still being retried must not wipe the mail we are about to send.
    office.forgotten_buyers.retain(|buyer| *buyer != input.buyer_id);
    acknowledge(&mut office, &format!("forget:{}", input.buyer_id));
    let request = Effect::new(
        "payments",
        "charge",
        format!("charge:{}", input.ticket_id),
        json!({ "chargeId": input.ticket_id, "amountCents": office.price_cents, "cardToken": input.card_token }),
    );
    let charge = post(&mut office, request.reply("payment.result"));
    let log = json!({ "event": "ticket_reserved", "ticketId": input.ticket_id, "buyerEmail": input.buyer_email });
    Step::new(office, "reserved").effects(vec![charge]).log(vec![log])
}
