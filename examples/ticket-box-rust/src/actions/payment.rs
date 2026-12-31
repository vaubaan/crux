use crate::domain::tickets::{acknowledge, post, ticket_id_of, BoxOffice, Status};
use crux::{json, Action, Ctx, Effect, EffectReply, Step, Value};
use serde::Deserialize;

fn confirmation_mail(office: &mut BoxOffice, ticket_id: &str) -> Vec<Effect> {
    let Some(ticket) = office.tickets.get(ticket_id) else { return Vec::new() };
    let Some(email) = ticket.buyer_email.clone() else { return Vec::new() };
    let request = Effect::new(
        "mailer",
        "send",
        format!("mail:confirmed:{}", ticket.id),
        json!({ "ticketId": ticket.id, "buyerId": ticket.buyer_id, "template": "confirmed", "buyerEmail": email }),
    );
    vec![post(office, request.reply("effect.done"))]
}

/// Applies what the payment provider answered for a charge or a refund.
pub fn payment_result() -> Action<BoxOffice> {
    Action { name: "payment.result", about: "Apply the payment provider answer for a charge or a refund", run: apply_result }
}

fn apply_result(mut office: BoxOffice, input: Value, _ctx: &Ctx) -> Step<BoxOffice> {
    let Ok(reply) = serde_json::from_value::<EffectReply>(input) else {
        return Step::new(office, "invalid_input");
    };
    if reply.status != "ok" {
        return Step::new(office, "will_retry");
    }
    acknowledge(&mut office, &reply.key);
    let ticket_id = ticket_id_of(&reply.key).to_string();
    let Some(current) = office.tickets.get(&ticket_id).map(|ticket| ticket.status) else {
        return Step::new(office, "unknown_ticket");
    };
    let status = reply.result["status"].as_str().unwrap_or("");

    if reply.key.starts_with("charge:") && current == Status::Pending {
        if status == "paid" {
            office.tickets[&ticket_id].status = Status::Confirmed;
            let effects = confirmation_mail(&mut office, &ticket_id);
            return Step::new(office, "confirmed").effects(effects);
        }
        office.tickets[&ticket_id].status = Status::Released;
        return Step::new(office, "released");
    }
    if reply.key.starts_with("refund:") && current == Status::Refunding && status == "refunded" {
        office.tickets[&ticket_id].status = Status::Refunded;
        return Step::new(office, "refunded");
    }
    Step::new(office, "ignored")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefundInput {
    ticket_id: String,
}

/// Starts a refund. The ticket is refunded only when the provider confirms.
pub fn refund() -> Action<BoxOffice> {
    Action { name: "ticket.refund", about: "Refund a confirmed ticket", run: start_refund }
}

fn start_refund(mut office: BoxOffice, input: Value, _ctx: &Ctx) -> Step<BoxOffice> {
    let Ok(input) = serde_json::from_value::<RefundInput>(input) else {
        return Step::new(office, "invalid_input");
    };
    let confirmed = office.tickets.get(&input.ticket_id).is_some_and(|ticket| ticket.status == Status::Confirmed);
    if !confirmed {
        return Step::new(office, "not_refundable");
    }
    office.tickets[&input.ticket_id].status = Status::Refunding;
    let request = Effect::new("payments", "refund", format!("refund:{}", input.ticket_id), json!({ "chargeId": input.ticket_id }));
    let request = post(&mut office, request.reply("payment.result"));
    let log = json!({ "event": "refund_started", "ticketId": input.ticket_id });
    Step::new(office, "refund_started").effects(vec![request]).log(vec![log])
}

/// A request that needs no follow-up was answered: stop retrying it.
pub fn effect_done() -> Action<BoxOffice> {
    Action { name: "effect.done", about: "Stop retrying a request once it has been answered", run: stop_retrying }
}

fn stop_retrying(mut office: BoxOffice, input: Value, _ctx: &Ctx) -> Step<BoxOffice> {
    let Ok(reply) = serde_json::from_value::<EffectReply>(input) else {
        return Step::new(office, "invalid_input");
    };
    if reply.status != "ok" {
        return Step::new(office, "will_retry");
    }
    acknowledge(&mut office, &reply.key);
    Step::new(office, "acknowledged")
}

/// Background job: sends again every request that has no answer yet. Keys make this safe.
pub fn reconcile() -> Action<BoxOffice> {
    Action { name: "system.reconcile", about: "Retry every request that has no answer yet", run: retry_all }
}

fn retry_all(office: BoxOffice, _input: Value, _ctx: &Ctx) -> Step<BoxOffice> {
    let effects = office.outbox.values().cloned().collect();
    Step::new(office, "reconciled").effects(effects)
}
