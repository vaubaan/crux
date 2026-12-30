"""Sole authorized os.environ boundary for ticket-box (enforced by ARCH-001 & ARCH-006)."""

from __future__ import annotations

import os
from dataclasses import dataclass

DST_WEBHOOK_SECRET = "whsec_ticket_box_dst_secret"


@dataclass(frozen=True)
class ScopedTicketSecrets:
    payments_api_key: str
    webhook_secret: str


def load_scoped_secrets(env: str) -> ScopedTicketSecrets:
    if env == "dst":
        return ScopedTicketSecrets(
            payments_api_key="sk_test_dst_fake",
            webhook_secret=DST_WEBHOOK_SECRET,
        )
    return ScopedTicketSecrets(
        payments_api_key=os.environ.get("PAYMENTS_API_KEY", ""),
        webhook_secret=os.environ.get("STRIPE_WEBHOOK_SECRET", ""),
    )
