//! Production Notifications Sink adapter boundary (isolated from syncs/ and surface/).

use std::collections::BTreeMap;

use crux_rs::types::CallOutcome;

pub fn track_notification_adapter(
    _event: &str,
    _payload: &BTreeMap<String, String>,
) -> CallOutcome<bool> {
    CallOutcome::AmbiguousTimeout
}
