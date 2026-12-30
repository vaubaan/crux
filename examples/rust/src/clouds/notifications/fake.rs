//! Faithful in-memory Notifications Sink fake with GDPR purge and outage simulation.

use std::collections::BTreeMap;

use super::contract::{NotificationEvent, NotificationsLedger};

pub fn record_notification(
    ledger: &mut NotificationsLedger,
    event: &str,
    ticket_id: &str,
    buyer_id: &str,
    org_id: &str,
    payload: &BTreeMap<String, String>,
) {
    if ledger.temporarily_down || ledger.purged_subjects.contains(buyer_id) {
        return;
    }
    ledger.events.push(NotificationEvent {
        event: event.to_string(),
        ticket_id: ticket_id.to_string(),
        buyer_id: buyer_id.to_string(),
        org_id: org_id.to_string(),
        payload: payload.clone(),
    });
}

pub fn purge_notification_subject(ledger: &mut NotificationsLedger, buyer_id: &str) {
    ledger.purged_subjects.insert(buyer_id.to_string());
    ledger.events.retain(|ev| ev.buyer_id != buyer_id);
}
