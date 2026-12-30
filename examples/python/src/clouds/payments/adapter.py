"""Production Payments Cloud adapter boundary (isolated from syncs/ and surface/)."""

from __future__ import annotations

from crux_py.core_types import CallOutcome


def create_charge_adapter(
    _api_key: str,
    _charge_id: str,
    _amount_cents: int,
    _idempotency_key: str,
) -> CallOutcome[dict[str, str]]:
    return CallOutcome(status="ambiguous_timeout")


def refund_charge_adapter(
    _api_key: str,
    _charge_id: str,
    _idempotency_key: str,
) -> CallOutcome[dict[str, bool]]:
    return CallOutcome(status="ambiguous_timeout")
