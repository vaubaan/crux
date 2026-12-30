"""Crux v3.0 Thin Composition Root for ticket-box (enforced by ARCH-010 & ARCH-011)."""

from __future__ import annotations

from typing import cast

from crux_py.core_types import DataClassification
from crux_py.runtime import CruxApp, create_crux_app, define_cloud, define_policy, define_widget
from src.clouds.notifications.contract import (
    FIELD_CLASSIFICATIONS as NOTIF_FIELDS,
    NOTIFICATIONS_OPERATIONS,
)
from src.clouds.payments.contract import (
    FIELD_CLASSIFICATIONS as PAYMENTS_FIELDS,
    PAYMENTS_OPERATIONS,
)
from src.domain.box_office import TicketWorld
from src.domain.policies import TICKET_ACTIONS, evaluate_ticket_policy
from src.harness import execute_ticket_effect, init_world, is_world_settled, reconcile_world
from src.laws.ticket_laws import TICKET_LAWS
from src.surface.widgets.box_office_widget import BOX_OFFICE_WIDGET, render_box_office_text
from src.syncs.ticket_syncs import TicketVariant, create_ticket_syncs


def create_app(variant: TicketVariant = "clean") -> CruxApp[TicketWorld]:
    return create_crux_app(
        name="ticket-box",
        target_org_id="orgA",
        clouds=(
            define_cloud(
                name="payments",
                label="Payments Cloud",
                fields=cast(dict[str, DataClassification], PAYMENTS_FIELDS),
                operations=PAYMENTS_OPERATIONS,
            ),
            define_cloud(
                name="notifications",
                label="Notifications Sink",
                fields=cast(dict[str, DataClassification], NOTIF_FIELDS),
                operations=NOTIFICATIONS_OPERATIONS,
            ),
        ),
        policy=define_policy(actions=TICKET_ACTIONS, evaluate=evaluate_ticket_policy),
        syncs=create_ticket_syncs(variant),
        laws=TICKET_LAWS,
        widgets=(
            define_widget(
                uri=BOX_OFFICE_WIDGET.resource_uri,
                title="Ticket Box Status",
                allowed_domains=BOX_OFFICE_WIDGET.allowed_domains,
                has_text_fallback=BOX_OFFICE_WIDGET.has_text_fallback,
                render_text_fallback=render_box_office_text,
            ),
        ),
        init_state=init_world,
        execute_effect=lambda eff, st, allowed: execute_ticket_effect(eff, st, allowed),
        reconcile=reconcile_world,
        is_settled=is_world_settled,
    )


app = create_app()
