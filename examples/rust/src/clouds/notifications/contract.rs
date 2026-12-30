//! Notifications Sink contract — data classifications & operations (ARCH-007).

use std::collections::{BTreeMap, BTreeSet};

use crux_rs::types::DataClassification;

pub const FIELD_CLASSIFICATIONS: &[(&str, DataClassification)] = &[
    ("event", DataClassification::Public),
    ("ticketId", DataClassification::Public),
    ("orgId", DataClassification::Internal),
    ("buyerEmail", DataClassification::Pii),
    ("webhookSecret", DataClassification::Secret),
];

pub const NOTIFICATIONS_OPERATIONS: &[&str] = &["trackEvent", "purgeSubject"];

#[derive(Debug, Clone)]
pub struct NotificationEvent {
    pub event: String,
    pub ticket_id: String,
    pub buyer_id: String,
    pub org_id: String,
    pub payload: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default)]
pub struct NotificationsLedger {
    pub events: Vec<NotificationEvent>,
    pub purged_subjects: BTreeSet<String>,
    pub temporarily_down: bool,
}
