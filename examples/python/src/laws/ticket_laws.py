"""Four plain-English laws for ticket-box (strict ARCH-009: <=12 lines, depth <=1, zero regexes)."""

from __future__ import annotations

from typing import Any

from crux_py.core_types import LawDefinition
from crux_py.runtime import define_law
from src.clouds.notifications.contract import FIELD_CLASSIFICATIONS as NOTIF_FIELDS
from src.domain.box_office import Ticket, TicketWorld, count_active_tickets, is_active_ticket


def _is_allowed_field(key: str) -> bool:
    return NOTIF_FIELDS.get(key) in {"public", "internal"}


def _contains_sensitive_value(value: Any, sensitive: list[str]) -> bool:
    if not isinstance(value, str):
        return False
    return any(bool(s) and s in value for s in sensitive)


def _find_payload_leak(payload: dict[str, Any], sensitive: list[str]) -> str | None:
    bad_key = next((k for k in payload if not _is_allowed_field(k)), None)
    if bad_key is not None:
        return f'Disallowed key "{bad_key}" leaked'
    bad_val = next(
        (k for k, v in payload.items() if _contains_sensitive_value(v, sensitive)),
        None,
    )
    return f'Sensitive value leaked in "{bad_val}"' if bad_val is not None else None


def _check_ticket_settlement(ticket: Ticket, world: TicketWorld) -> str | None:
    charge = world.payments.charges.get(ticket.ticket_id)
    if ticket.status == "confirmed" and (charge is None or charge.status != "paid"):
        return f"Confirmed ticket {ticket.ticket_id} lacks a paid non-refunded charge"
    paid_charge = charge is not None and charge.status == "paid"
    if ticket.status in {"refunded", "released"} and (is_active_ticket(ticket) or paid_charge):
        return (
            f"Inactive ticket {ticket.ticket_id} ({ticket.status}) "
            "still holds a seat or paid charge"
        )
    return None


def _check_anonymized_buyers(world: TicketWorld) -> str | None:
    email_left = next(
        (t for t in world.tickets.values() if t.buyer_id in world.anonymized_buyers and t.buyer_email),
        None,
    )
    if email_left is not None:
        return f"GDPR: erased buyer {email_left.buyer_id} still has buyerEmail"
    notif_left = next(
        (e for e in world.notifications.events if e.buyer_id in world.anonymized_buyers),
        None,
    )
    if notif_left is not None:
        return f"GDPR: erased buyer {notif_left.buyer_id} still has notification event"
    return None


def check_no_overselling(world: TicketWorld) -> bool | str:
    active = count_active_tickets(world)
    if active > world.event.capacity:
        return f"Oversold: {active} active tickets > capacity {world.event.capacity}"
    return True


def check_paid_or_released(world: TicketWorld) -> bool | str:
    pending = sum(1 for ob in world.obligations if ob.status == "pending")
    if pending > 0:
        return f"Liveness: {pending} pending obligation(s) remain"
    err = next(
        (e for t in world.tickets.values() if (e := _check_ticket_settlement(t, world))),
        None,
    )
    return err if err is not None else True


def check_tenant_and_agent_isolation(world: TicketWorld) -> bool | str:
    if world.security_violations:
        return f"Security violation: {world.security_violations[0]}"
    foreign = next(
        (t for t in world.tickets.values() if t.org_id != world.event.org_id),
        None,
    )
    if foreign is not None:
        return f"Cross-tenant ticket {foreign.ticket_id} belongs to {foreign.org_id}"
    return True


def check_zero_pii_or_secret_leak(world: TicketWorld) -> bool | str:
    sensitive = world.known_sensitive_values
    notif_leak = next(
        (m for e in world.notifications.events if (m := _find_payload_leak(e.payload, sensitive))),
        None,
    )
    if notif_leak is not None:
        return f"Notification leak: {notif_leak}"
    tel_leak = next(
        (m for r in world.telemetry if (m := _find_payload_leak(r.payload, sensitive))),
        None,
    )
    if tel_leak is not None:
        return f"Telemetry leak: {tel_leak}"
    gdpr_err = _check_anonymized_buyers(world)
    return gdpr_err if gdpr_err is not None else True


TICKET_LAWS: tuple[LawDefinition[TicketWorld], ...] = (
    define_law(
        id="law_no_overselling",
        kind="safety",
        statement="Active tickets (pending + confirmed) never exceed event capacity.",
        holds=check_no_overselling,
    ),
    define_law(
        id="law_paid_or_released",
        kind="liveness",
        statement=(
            "Once settled, zero pending obligations remain, confirmed tickets are paid, "
            "and refunded/released tickets hold no seat."
        ),
        holds=check_paid_or_released,
    ),
    define_law(
        id="law_tenant_and_agent_isolation",
        kind="security",
        statement=(
            "Zero unauthorized mutations occur and every ticket belongs "
            "to its declared tenant (orgA)."
        ),
        holds=check_tenant_and_agent_isolation,
    ),
    define_law(
        id="law_zero_pii_or_secret_leak",
        kind="gdpr",
        statement=(
            "Zero buyerEmail or webhookSecret keys/values leak to notifications or "
            "telemetry, and anonymized buyers are erased everywhere."
        ),
        holds=check_zero_pii_or_secret_leak,
    ),
)
