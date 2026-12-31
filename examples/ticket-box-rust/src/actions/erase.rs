use crate::domain::tickets::{acknowledge, post, BoxOffice};
use crux::{json, Action, Ctx, Effect, Step, Value};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EraseInput {
    buyer_id: String,
}

/// Right to be forgotten: drops the buyer's e-mail everywhere we keep it.
pub fn erase_buyer() -> Action<BoxOffice> {
    Action { name: "buyer.erase", about: "Forget a buyer (GDPR erasure)", run }
}

fn run(mut office: BoxOffice, input: Value, _ctx: &Ctx) -> Step<BoxOffice> {
    let Ok(input) = serde_json::from_value::<EraseInput>(input) else {
        return Step::new(office, "invalid_input");
    };
    for ticket in office.tickets.values_mut() {
        if ticket.buyer_id == input.buyer_id {
            ticket.buyer_email = None;
        }
    }
    // A mail still waiting to be retried would bring the address back: drop it too.
    let pending: Vec<String> = office
        .outbox
        .values()
        .filter(|request| request.cloud == "mailer" && request.input.get("buyerId").and_then(Value::as_str) == Some(input.buyer_id.as_str()))
        .map(|request| request.key.clone())
        .collect();
    for key in pending {
        acknowledge(&mut office, &key);
    }
    office.forgotten_buyers.retain(|buyer| *buyer != input.buyer_id);
    office.forgotten_buyers.push(input.buyer_id.clone());
    let request = Effect::new("mailer", "forget", format!("forget:{}", input.buyer_id), json!({ "buyerId": input.buyer_id }));
    let forget = post(&mut office, request.reply("effect.done"));
    Step::new(office, "erased").effects(vec![forget])
}
