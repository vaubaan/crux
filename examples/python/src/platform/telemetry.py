"""Schema-driven PII/secret redactor and sole stdout/stderr boundary (enforced by ARCH-002)."""

from __future__ import annotations

import sys
from typing import Any, Mapping


def redact_payload(payload: Mapping[str, Any], schema: Mapping[str, str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in payload.items():
        level = schema.get(key, "pii")
        if level == "secret":
            out[key] = "[REDACTED_SECRET]"
        elif level == "pii":
            out[key] = f"[REDACTED_PII:{len(value)}ch]" if isinstance(value, str) else "[REDACTED_PII]"
        else:
            out[key] = value
    return out


def allowlisted_payload(payload: Mapping[str, Any], schema: Mapping[str, str]) -> dict[str, Any]:
    return {
        key: value
        for key, value in payload.items()
        if schema.get(key) in {"public", "internal"}
    }


def emit_stdout(message: str) -> None:
    print(message)


def emit_stderr(message: str) -> None:
    print(message, file=sys.stderr)
