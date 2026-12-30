"""Payments Cloud contract — data classifications & operations (ARCH-007)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

FIELD_CLASSIFICATIONS: dict[str, str] = {
    "chargeId": "public",
    "ticketId": "public",
    "orgId": "internal",
    "amountCents": "public",
    "buyerEmail": "pii",
    "webhookSecret": "secret",
}

PAYMENTS_OPERATIONS: tuple[str, ...] = ("createCharge", "refundCharge", "anonymizeBuyer")

ChargeStatus = Literal["pending", "paid", "failed", "refunded"]


@dataclass
class PaymentCharge:
    charge_id: str
    ticket_id: str
    buyer_id: str
    org_id: str
    amount_cents: int
    status: ChargeStatus = "pending"
    anonymized: bool = False


@dataclass
class PaymentsLedger:
    charges: dict[str, PaymentCharge] = field(default_factory=dict)
    applied_idempotency_keys: set[str] = field(default_factory=set)
