use super::contract::{Charge, PaymentsCloud};
use crux::{json, Effect, Fake, FakeReply, Value};

/// In-memory payment provider. Idempotent on chargeId, like the real one.
pub fn payments_fake() -> Fake {
    Fake::new(PaymentsCloud::default, handle)
}

fn handle(mut cloud: PaymentsCloud, effect: &Effect) -> FakeReply<PaymentsCloud> {
    let charge_id = effect.input.get("chargeId").and_then(Value::as_str).unwrap_or("").to_string();
    let existing = cloud.charges.get(&charge_id).cloned();
    if effect.op == "charge" && existing.is_none() {
        let declined = effect.input.get("cardToken").and_then(Value::as_str) == Some("tok_declined");
        let amount_cents = effect.input.get("amountCents").and_then(Value::as_u64).unwrap_or(0);
        cloud.charges.insert(charge_id.clone(), Charge { status: if declined { "declined".into() } else { "paid".into() }, amount_cents });
        if !declined {
            *cloud.captures.entry(charge_id.clone()).or_insert(0) += 1;
        }
    }
    if effect.op == "refund" && existing.is_some_and(|charge| charge.status == "paid") {
        cloud.charges[&charge_id].status = "refunded".into();
    }
    let status = cloud.charges.get(&charge_id).map(|charge| charge.status.clone()).unwrap_or_else(|| "missing".into());
    FakeReply::new(cloud).result(json!({ "status": status }))
}
