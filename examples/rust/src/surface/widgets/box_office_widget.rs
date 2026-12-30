//! Minimal zero-network MCP Widget for ticket-box (strict ARCH-008 & ARCH-005).

use crux_rs::types::McpWidgetManifest;

use crate::domain::box_office::{count_active_tickets, TicketWorld};

pub const BOX_OFFICE_WIDGET: McpWidgetManifest = McpWidgetManifest {
    id: "box-office-status",
    resource_uri: "ui://ticket-box/status",
    mime_type: "text/html;profile=mcp-app",
    allowed_domains: &[],
    canonical_states: &[
        "idle",
        "pending",
        "settled",
        "rejected",
        "ambiguous_timeout",
    ],
    has_text_fallback: true,
};

pub fn render_box_office_text(world: &TicketWorld) -> String {
    let active = count_active_tickets(world);
    let total = world.tickets.len();
    format!(
        "Event {} ({}): {}/{} seats held ({total} total ticket(s))",
        world.event.event_id, world.event.org_id, active, world.event.capacity
    )
}
