"""Minimal zero-network MCP Widget for ticket-box (strict ARCH-008 & ARCH-005)."""

from __future__ import annotations

from typing import Any

from crux_py.core_types import McpWidgetManifest
from src.domain.box_office import TicketWorld, count_active_tickets

BOX_OFFICE_WIDGET = McpWidgetManifest(
    id="box-office-status",
    resource_uri="ui://ticket-box/status",
    mime_type="text/html;profile=mcp-app",
    allowed_domains=(),
    canonical_states=("idle", "pending", "settled", "rejected", "ambiguous_timeout"),
    has_text_fallback=True,
)


def render_box_office_text(state: Any) -> str:
    world: TicketWorld = state
    active = count_active_tickets(world)
    total = len(world.tickets)
    return (
        f"Event {world.event.event_id} ({world.event.org_id}): "
        f"{active}/{world.event.capacity} seats held ({total} total ticket(s))"
    )
