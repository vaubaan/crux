"""Minimal MCP Surface Handler — routes strictly through src/app.py (enforced by ARCH-010)."""

from __future__ import annotations

from typing import Any

from crux_py.core_types import ExecutionContext
from crux_py.runtime import DispatchResult
from src.app import app
from src.domain.box_office import TicketWorld
from src.surface.widgets.box_office_widget import BOX_OFFICE_WIDGET, render_box_office_text

TICKET_BOX_WIDGET = BOX_OFFICE_WIDGET


def handle_mcp_command(
    ctx: ExecutionContext,
    action: str,
    target_org_id: str,
    payload: dict[str, Any],
    state: TicketWorld,
) -> DispatchResult[TicketWorld]:
    return app.dispatch(ctx, action, target_org_id, payload, state)


def render_status_fallback(state: TicketWorld) -> str:
    return render_box_office_text(state)
