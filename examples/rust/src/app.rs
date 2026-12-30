//! Crux v3.0 Thin Composition Root for ticket-box (enforced by ARCH-010 & ARCH-011).

use crux_rs::runtime::{CloudSpec, CruxApp, PolicySpec, WidgetSpec};

use crate::clouds::notifications::contract::{
    FIELD_CLASSIFICATIONS as NOTIF_FIELDS, NOTIFICATIONS_OPERATIONS,
};
use crate::clouds::payments::contract::{
    FIELD_CLASSIFICATIONS as PAYMENTS_FIELDS, PAYMENTS_OPERATIONS,
};
use crate::domain::box_office::TicketWorld;
use crate::domain::policies::{evaluate_ticket_policy, TICKET_ACTIONS};
pub use crate::harness::init_world;
use crate::laws::ticket_laws::TICKET_LAWS;
use crate::surface::widgets::box_office_widget::BOX_OFFICE_WIDGET;
use crate::syncs::ticket_syncs::{build_ticket_syncs, TicketVariant};

pub fn build_app_variant(variant: TicketVariant) -> CruxApp<TicketWorld> {
    let clouds = vec![
        CloudSpec {
            name: "payments",
            label: "Payments Cloud",
            fields: PAYMENTS_FIELDS.to_vec(),
            operations: PAYMENTS_OPERATIONS.to_vec(),
        },
        CloudSpec {
            name: "notifications",
            label: "Notifications Sink",
            fields: NOTIF_FIELDS.to_vec(),
            operations: NOTIFICATIONS_OPERATIONS.to_vec(),
        },
    ];
    let policy = PolicySpec {
        actions: TICKET_ACTIONS.to_vec(),
        evaluate: Box::new(evaluate_ticket_policy),
    };
    let widgets = vec![WidgetSpec {
        uri: BOX_OFFICE_WIDGET.resource_uri,
        title: "Ticket Box Status",
        allowed_domains: BOX_OFFICE_WIDGET.allowed_domains.to_vec(),
        has_text_fallback: BOX_OFFICE_WIDGET.has_text_fallback,
        render_text_fallback: Box::new(|summary| format!("Ticket Box: {summary}")),
    }];
    CruxApp::new(
        "ticket-box",
        "orgA",
        clouds,
        policy,
        build_ticket_syncs(variant),
        TICKET_LAWS.to_vec(),
        widgets,
    )
}

pub fn build_app() -> CruxApp<TicketWorld> {
    build_app_variant(TicketVariant::Clean)
}
