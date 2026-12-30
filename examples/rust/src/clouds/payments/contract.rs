//! Payments Cloud contract — data classifications & operations (ARCH-007).

use std::collections::{BTreeMap, BTreeSet};

use crux_rs::types::DataClassification;

pub const FIELD_CLASSIFICATIONS: &[(&str, DataClassification)] = &[
    ("chargeId", DataClassification::Public),
    ("ticketId", DataClassification::Public),
    ("orgId", DataClassification::Internal),
    ("amountCents", DataClassification::Public),
    ("buyerEmail", DataClassification::Pii),
    ("webhookSecret", DataClassification::Secret),
];

pub const PAYMENTS_OPERATIONS: &[&str] = &["createCharge", "refundCharge", "anonymizeBuyer"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChargeStatus {
    Pending,
    Paid,
    Failed,
    Refunded,
}

#[derive(Debug, Clone)]
pub struct PaymentCharge {
    pub charge_id: String,
    pub ticket_id: String,
    pub buyer_id: String,
    pub org_id: String,
    pub amount_cents: u64,
    pub status: ChargeStatus,
    pub anonymized: bool,
}

#[derive(Debug, Clone, Default)]
pub struct PaymentsLedger {
    pub charges: BTreeMap<String, PaymentCharge>,
    pub applied_idempotency_keys: BTreeSet<String>,
}
