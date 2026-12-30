"""Faithful in-memory Payments Cloud fake with idempotency keys."""

from __future__ import annotations

from typing import Any

from .contract import PaymentCharge, PaymentsLedger


def apply_payments_command(
    ledger: PaymentsLedger,
    command: str,
    idempotency_key: str,
    payload: dict[str, Any],
) -> None:
    if idempotency_key in ledger.applied_idempotency_keys:
        return
    ledger.applied_idempotency_keys.add(idempotency_key)

    if command == "createCharge":
        ticket_id = str(payload.get("ticketId", ""))
        if ticket_id not in ledger.charges:
            ledger.charges[ticket_id] = PaymentCharge(
                charge_id=str(payload.get("chargeId", f"chg_{ticket_id}")),
                ticket_id=ticket_id,
                buyer_id=str(payload.get("buyerId", "")),
                org_id=str(payload.get("orgId", "orgA")),
                amount_cents=int(payload.get("amountCents", 5000)),
                status="pending",
            )
        return

    if command == "refundCharge":
        ticket_id = str(payload.get("ticketId", ""))
        existing = ledger.charges.get(ticket_id)
        if existing is not None:
            existing.status = "refunded"
        else:
            ledger.charges[ticket_id] = PaymentCharge(
                charge_id=str(payload.get("chargeId", f"chg_{ticket_id}")),
                ticket_id=ticket_id,
                buyer_id=str(payload.get("buyerId", "")),
                org_id=str(payload.get("orgId", "orgA")),
                amount_cents=int(payload.get("amountCents", 5000)),
                status="refunded",
            )
        return

    if command == "anonymizeBuyer":
        buyer_id = str(payload.get("buyerId", ""))
        for charge in ledger.charges.values():
            if charge.buyer_id == buyer_id:
                charge.anonymized = True
