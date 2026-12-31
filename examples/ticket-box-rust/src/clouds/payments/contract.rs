use crux::{Cloud, Level};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

/// What we are allowed to ask the payment provider, and how sensitive each field is.
pub fn payments() -> Cloud {
    Cloud {
        name: "payments",
        about: "Card payments (charge, refund)",
        ops: vec!["charge", "refund"],
        fields: vec![("chargeId", Level::Internal), ("amountCents", Level::Internal), ("cardToken", Level::Secret)],
    }
}

/// What the provider holds, as the simulation models it. Laws read this.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Charge {
    pub status: String,
    pub amount_cents: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PaymentsCloud {
    pub charges: IndexMap<String, Charge>,
    /// How many times money actually moved, per charge. Must never exceed 1.
    pub captures: IndexMap<String, u32>,
}
