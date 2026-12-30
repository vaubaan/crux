//! Production Payments Cloud adapter boundary (isolated from syncs/ and surface/).

use crux_rs::types::CallOutcome;

pub fn create_charge_adapter(
    _api_key: &str,
    _charge_id: &str,
    _amount_cents: u64,
    _idempotency_key: &str,
) -> CallOutcome<String> {
    CallOutcome::AmbiguousTimeout
}

pub fn refund_charge_adapter(
    _api_key: &str,
    _charge_id: &str,
    _idempotency_key: &str,
) -> CallOutcome<bool> {
    CallOutcome::AmbiguousTimeout
}
