"""Faithful in-memory Notifications Sink fake with GDPR purge and outage simulation."""

from __future__ import annotations

from typing import Any

from .contract import NotificationEvent, NotificationsLedger


def record_notification(
    ledger: NotificationsLedger,
    event: str,
    ticket_id: str,
    buyer_id: str,
    org_id: str,
    payload: dict[str, Any],
) -> None:
    if ledger.temporarily_down or buyer_id in ledger.purged_subjects:
        return
    ledger.events.append(NotificationEvent(event, ticket_id, buyer_id, org_id, dict(payload)))


def purge_notification_subject(ledger: NotificationsLedger, buyer_id: str) -> None:
    ledger.purged_subjects.add(buyer_id)
    ledger.events = [ev for ev in ledger.events if ev.buyer_id != buyer_id]
