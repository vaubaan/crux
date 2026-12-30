//! Faithful in-memory Payments Cloud fake with idempotency keys.

use std::collections::BTreeMap;

use super::contract::{ChargeStatus, PaymentCharge, PaymentsLedger};

pub fn apply_payments_command(
    ledger: &mut PaymentsLedger,
    command: &str,
    idempotency_key: &str,
    payload: &BTreeMap<String, String>,
) {
    if ledger.applied_idempotency_keys.contains(idempotency_key) {
        return;
    }
    ledger
        .applied_idempotency_keys
        .insert(idempotency_key.to_string());

    if command == "createCharge" {
        let ticket_id = payload.get("ticketId").cloned().unwrap_or_default();
        ledger
            .charges
            .entry(ticket_id.clone())
            .or_insert_with(|| PaymentCharge {
                charge_id: payload
                    .get("chargeId")
                    .cloned()
                    .unwrap_or_else(|| format!("chg_{ticket_id}")),
                ticket_id,
                buyer_id: payload.get("buyerId").cloned().unwrap_or_default(),
                org_id: payload
                    .get("orgId")
                    .cloned()
                    .unwrap_or_else(|| "orgA".to_string()),
                amount_cents: payload
                    .get("amountCents")
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(5000),
                status: ChargeStatus::Pending,
                anonymized: false,
            });
        return;
    }

    if command == "refundCharge" {
        let ticket_id = payload.get("ticketId").cloned().unwrap_or_default();
        if let Some(existing) = ledger.charges.get_mut(&ticket_id) {
            existing.status = ChargeStatus::Refunded;
        } else {
            ledger.charges.insert(
                ticket_id.clone(),
                PaymentCharge {
                    charge_id: payload
                        .get("chargeId")
                        .cloned()
                        .unwrap_or_else(|| format!("chg_{ticket_id}")),
                    ticket_id,
                    buyer_id: payload.get("buyerId").cloned().unwrap_or_default(),
                    org_id: payload
                        .get("orgId")
                        .cloned()
                        .unwrap_or_else(|| "orgA".to_string()),
                    amount_cents: 5000,
                    status: ChargeStatus::Refunded,
                    anonymized: false,
                },
            );
        }
        return;
    }

    if command == "anonymizeBuyer" {
        let buyer_id = payload.get("buyerId").map(String::as_str).unwrap_or("");
        for charge in ledger.charges.values_mut() {
            if charge.buyer_id == buyer_id {
                charge.anonymized = true;
            }
        }
    }
}
