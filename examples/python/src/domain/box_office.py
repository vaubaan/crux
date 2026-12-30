"""Pure Box Office domain types & helpers (ARCH-003/004/005 clean)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

from crux_py.core_types import PendingObligation
from src.clouds.notifications.contract import NotificationsLedger
from src.clouds.payments.contract import PaymentsLedger

TicketStatus = Literal["pending", "confirmed", "refunded", "released"]


@dataclass(frozen=True)
class BoxOfficeEvent:
    event_id: str = "event_1"
    capacity: int = 2
    price_cents: int = 5000
    org_id: str = "orgA"


@dataclass
class Ticket:
    ticket_id: str
    event_id: str
    buyer_id: str
    org_id: str
    buyer_email: str | None = None
    status: TicketStatus = "pending"


@dataclass(frozen=True)
class TelemetryRecord:
    event: str
    payload: dict[str, Any]


@dataclass
class TicketWorld:
    event: BoxOfficeEvent = field(default_factory=BoxOfficeEvent)
    tickets: dict[str, Ticket] = field(default_factory=dict)
    anonymized_buyers: set[str] = field(default_factory=set)
    processed_webhooks: set[str] = field(default_factory=set)
    obligations: list[PendingObligation] = field(default_factory=list)
    payments: PaymentsLedger = field(default_factory=PaymentsLedger)
    notifications: NotificationsLedger = field(default_factory=NotificationsLedger)
    telemetry: list[TelemetryRecord] = field(default_factory=list)
    security_violations: list[str] = field(default_factory=list)
    known_sensitive_values: list[str] = field(default_factory=list)
    step_counter: int = 0


DEFAULT_EVENT = BoxOfficeEvent()


def is_active_ticket(ticket: Ticket) -> bool:
    return ticket.status in {"pending", "confirmed"}


def count_active_tickets(world: TicketWorld) -> int:
    return sum(1 for t in world.tickets.values() if is_active_ticket(t))
