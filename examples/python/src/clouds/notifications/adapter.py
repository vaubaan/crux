"""Production Notifications Sink adapter boundary (isolated from syncs/ and surface/)."""

from __future__ import annotations

from typing import Any

from crux_py.core_types import CallOutcome


def track_notification_adapter(_event: str, _payload: dict[str, Any]) -> CallOutcome[dict[str, bool]]:
    return CallOutcome(status="ambiguous_timeout")
