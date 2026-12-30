//! Minimal MCP Surface Handler — routes strictly through `src/app.rs` (enforced by ARCH-010).

use std::collections::BTreeMap;

use crux_rs::runtime::DispatchResult;
use crux_rs::types::ExecutionContext;

use crate::app::build_app;
use crate::domain::box_office::TicketWorld;
use crate::surface::widgets::box_office_widget::{render_box_office_text, BOX_OFFICE_WIDGET};

pub fn widget_uri() -> &'static str {
    BOX_OFFICE_WIDGET.resource_uri
}

pub fn handle_mcp_command(
    ctx: &ExecutionContext,
    action: &str,
    target_org_id: &str,
    payload: &BTreeMap<String, String>,
    state: TicketWorld,
) -> DispatchResult<TicketWorld> {
    let app = build_app();
    app.dispatch(ctx, action, target_org_id, payload, state)
}

pub fn render_status_fallback(world: &TicketWorld) -> String {
    render_box_office_text(world)
}
