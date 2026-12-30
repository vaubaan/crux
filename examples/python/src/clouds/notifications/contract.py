"""Notifications Sink contract — data classifications & operations (ARCH-007)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

FIELD_CLASSIFICATIONS: dict[str, str] = {
    "event": "public",
    "ticketId": "public",
    "orgId": "internal",
    "buyerEmail": "pii",
    "webhookSecret": "secret",
}

NOTIFICATIONS_OPERATIONS: tuple[str, ...] = ("trackEvent", "purgeSubject")


@dataclass
class NotificationEvent:
    event: str
    ticket_id: str
    buyer_id: str
    org_id: str
    payload: dict[str, Any]


@dataclass
class NotificationsLedger:
    events: list[NotificationEvent] = field(default_factory=list)
    purged_subjects: set[str] = field(default_factory=set)
    temporarily_down: bool = False
