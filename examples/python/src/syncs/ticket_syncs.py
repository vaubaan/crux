"""Pure state transitions & typed effects for ticket-box (ARCH-003/004/005 clean)."""

from __future__ import annotations

from typing import Any, Literal

from crux_py.core_types import (
    AsyncPropagationMetadata,
    CriticalEffect,
    Effect,
    ExecutionContext,
    SinkEffect,
)
from crux_py.runtime import SyncDefinition, SyncStepResult, define_sync
from src.clouds.notifications.contract import FIELD_CLASSIFICATIONS as NOTIF_FIELDS
from src.domain.box_office import TelemetryRecord, Ticket, TicketWorld, count_active_tickets
from src.platform.telemetry import allowlisted_payload

TicketVariant = Literal["clean", "buggy_oversell", "buggy_leak", "refactored"]


def _critical(
    ob_id: str,
    idem_key: str,
    cloud: str,
    command: str,
    payload: dict[str, Any],
    ctx: ExecutionContext,
) -> CriticalEffect:
    return CriticalEffect(
        obligation_id=ob_id,
        idempotency_key=idem_key,
        cloud=cloud,
        command=command,
        payload=payload,
        metadata=AsyncPropagationMetadata(
            trace_id=ctx.trace_id,
            env=ctx.env,
            idempotency_key=idem_key,
            org_id=ctx.org_id,
        ),
        version="v1",
    )


def _run_reserve(
    world: TicketWorld,
    payload: dict[str, Any],
    ctx: ExecutionContext,
    variant: TicketVariant,
) -> SyncStepResult[TicketWorld]:
    world.step_counter += 1
    ticket_id = str(payload.get("ticketId", "t1"))
    buyer_id = str(payload.get("buyerId", "buyer_1"))
    buyer_email = str(payload.get("buyerEmail", "alice@example.com"))
    org_id = str(payload.get("orgId", world.event.org_id))

    if buyer_id in world.anonymized_buyers:
        return SyncStepResult("denied", "buyer_anonymized", world)
    if ticket_id in world.tickets:
        return SyncStepResult("deduped", "ticket_already_exists", world)
    if variant != "buggy_oversell" and count_active_tickets(world) >= world.event.capacity:
        return SyncStepResult("denied", "event_sold_out", world)

    world.tickets[ticket_id] = Ticket(
        ticket_id=ticket_id,
        event_id=world.event.event_id,
        buyer_id=buyer_id,
        org_id=org_id,
        buyer_email=buyer_email,
        status="pending",
    )

    charge_eff = _critical(
        f"ob_charge_{ticket_id}",
        f"charge:{ticket_id}",
        "payments",
        "createCharge",
        {
            "chargeId": f"chg_{ticket_id}",
            "ticketId": ticket_id,
            "buyerId": buyer_id,
            "orgId": org_id,
            "amountCents": world.event.price_cents,
        },
        ctx,
    )

    if variant == "buggy_leak":
        secret_val = world.known_sensitive_values[0] if world.known_sensitive_values else "whsec_leaked"
        event_payload: dict[str, Any] = {
            "event": "ticket.reserved",
            "ticketId": ticket_id,
            "orgId": org_id,
            "buyerEmail": buyer_email,
            "webhookSecret": secret_val,
        }
    else:
        event_payload = allowlisted_payload(
            {"event": "ticket.reserved", "ticketId": ticket_id, "orgId": org_id, "buyerEmail": buyer_email},
            NOTIF_FIELDS,
        )

    world.telemetry.append(TelemetryRecord("ticket.reserved", dict(event_payload)))
    effects: list[Effect] = [charge_eff]
    if ctx.consent_flags.analytics or variant == "buggy_leak":
        effects.append(
            SinkEffect(
                cloud="notifications",
                event="ticket.reserved",
                payload=event_payload,
                requires_consent=True,
            )
        )
    return SyncStepResult("applied", "ticket_reserved", world, tuple(effects))


def _run_refund(
    world: TicketWorld,
    payload: dict[str, Any],
    ctx: ExecutionContext,
) -> SyncStepResult[TicketWorld]:
    world.step_counter += 1
    ticket_id = str(payload.get("ticketId", "t1"))
    org_id = str(payload.get("orgId", world.event.org_id))
    ticket = world.tickets.get(ticket_id)

    if ticket is None:
        return SyncStepResult("denied", "ticket_not_found", world)
    if ticket.status == "refunded":
        return SyncStepResult("deduped", "already_refunded", world)
    if ticket.status == "released":
        return SyncStepResult("denied", "ticket_released", world)

    ticket.status = "refunded"
    refund_eff = _critical(
        f"ob_refund_{ticket_id}",
        f"refund:{ticket_id}",
        "payments",
        "refundCharge",
        {
            "chargeId": f"chg_{ticket_id}",
            "ticketId": ticket_id,
            "buyerId": ticket.buyer_id,
            "orgId": org_id,
        },
        ctx,
    )
    safe_payload = allowlisted_payload(
        {"event": "ticket.refunded", "ticketId": ticket_id, "orgId": org_id},
        NOTIF_FIELDS,
    )
    world.telemetry.append(TelemetryRecord("ticket.refunded", dict(safe_payload)))

    effects: list[Effect] = [refund_eff]
    if ctx.consent_flags.analytics and ticket.buyer_id not in world.anonymized_buyers:
        effects.append(
            SinkEffect(
                cloud="notifications",
                event="ticket.refunded",
                payload=safe_payload,
                requires_consent=True,
            )
        )
    return SyncStepResult("applied", "ticket_refunded", world, tuple(effects))


def _run_payment_webhook(
    world: TicketWorld,
    payload: dict[str, Any],
) -> SyncStepResult[TicketWorld]:
    world.step_counter += 1
    event_id = str(payload.get("eventId", f"evt_{world.step_counter}"))
    ticket_id = str(payload.get("ticketId", "t1"))
    outcome = "failed" if payload.get("outcome") == "failed" else "succeeded"

    if event_id in world.processed_webhooks:
        return SyncStepResult("deduped", "duplicate_webhook_event", world)
    ticket = world.tickets.get(ticket_id)
    if ticket is None:
        return SyncStepResult("denied", "ticket_not_found", world)

    world.processed_webhooks.add(event_id)
    if outcome == "succeeded":
        if ticket.status == "refunded":
            return SyncStepResult("deduped", "ignored_late_success_after_refund", world)
        if ticket.status == "released":
            return SyncStepResult("deduped", "ignored_late_success_after_release", world)
        ticket.status = "confirmed"
        return SyncStepResult("applied", "ticket_confirmed", world)

    if ticket.status == "refunded":
        return SyncStepResult("deduped", "already_refunded", world)
    ticket.status = "released"
    return SyncStepResult("applied", "seat_released", world)


def _run_gdpr_anonymize(
    world: TicketWorld,
    payload: dict[str, Any],
    ctx: ExecutionContext,
) -> SyncStepResult[TicketWorld]:
    world.step_counter += 1
    buyer_id = str(payload.get("buyerId", "buyer_1"))
    org_id = str(payload.get("orgId", world.event.org_id))

    if buyer_id in world.anonymized_buyers:
        return SyncStepResult("deduped", "buyer_already_anonymized", world)
    world.anonymized_buyers.add(buyer_id)
    for ticket in world.tickets.values():
        if ticket.buyer_id == buyer_id:
            ticket.buyer_email = None

    effects: tuple[Effect, ...] = (
        _critical(
            f"ob_anon_pay_{buyer_id}",
            f"anon_pay:{buyer_id}",
            "payments",
            "anonymizeBuyer",
            {"buyerId": buyer_id, "orgId": org_id},
            ctx,
        ),
        _critical(
            f"ob_purge_notif_{buyer_id}",
            f"purge_notif:{buyer_id}",
            "notifications",
            "purgeSubject",
            {"buyerId": buyer_id, "orgId": org_id},
            ctx,
        ),
    )
    return SyncStepResult("applied", "buyer_anonymized", world, effects)


def create_ticket_syncs(variant: TicketVariant = "clean") -> tuple[SyncDefinition[TicketWorld], ...]:
    if variant == "refactored":
        table = {
            "ticket.reserve": lambda w, p, c: _run_reserve(w, p, c, "clean"),
            "ticket.refund": _run_refund,
            "webhook.payment": lambda w, p, _c: _run_payment_webhook(w, p),
            "gdpr.anonymize": _run_gdpr_anonymize,
        }
        return tuple(
            define_sync(action=act, description=f"Ticket box handler for {act}", run=fn)
            for act, fn in table.items()
        )

    return (
        define_sync(
            action="ticket.reserve",
            description="Reserve a seat within event capacity and open createCharge obligation",
            run=lambda w, p, c: _run_reserve(w, p, c, variant),
        ),
        define_sync(
            action="ticket.refund",
            description="Refund a ticket, release its seat, and open refundCharge obligation",
            run=_run_refund,
        ),
        define_sync(
            action="webhook.payment",
            description="Idempotently confirm paid tickets or release failed seats from Stripe webhook",
            run=lambda w, p, _c: _run_payment_webhook(w, p),
        ),
        define_sync(
            action="gdpr.anonymize",
            description="Erase buyer PII locally and fan out anonymizeBuyer + purgeSubject obligations",
            run=_run_gdpr_anonymize,
        ),
    )
