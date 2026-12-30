"""Crux Core Primitives for Python — parity with TypeScript and Rust.

Review the crux. Prove the rest.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Generic, Literal, TypeVar

DataClassification = Literal["public", "internal", "pii", "secret"]
FieldClassificationMap = dict[str, DataClassification]
RuntimeEnv = Literal["dst", "preview", "staging", "prod"]
Role = Literal["owner", "member", "viewer"]
LawKind = Literal["safety", "security", "gdpr", "liveness"]

T = TypeVar("T")
W = TypeVar("W")


@dataclass(frozen=True)
class CallOutcome(Generic[T]):
    status: Literal["ok", "rejected", "ambiguous_timeout"]
    data: T | None = None
    code: str | None = None
    retryable: bool = False


@dataclass(frozen=True)
class Principal:
    actor: Literal["user", "agent", "webhook", "system"]
    org_id: str = "orgA"
    user_id: str | None = None
    role: Role | None = None
    agent_id: str | None = None
    delegated_by: str | None = None
    scopes: tuple[str, ...] = ()
    approval_token: str | None = None
    provider: str | None = None
    verified_signature: bool = False
    job: str | None = None


@dataclass(frozen=True)
class ConsentFlags:
    analytics: bool = False
    marketing: bool = False


@dataclass(frozen=True)
class ExecutionContext:
    trace_id: str
    causation_id: str
    principal: Principal
    org_id: str
    consent_flags: ConsentFlags = field(default_factory=ConsentFlags)
    env: RuntimeEnv = "dst"


@dataclass(frozen=True)
class AsyncPropagationMetadata:
    trace_id: str
    env: RuntimeEnv
    idempotency_key: str
    org_id: str


@dataclass(frozen=True)
class CriticalEffect:
    obligation_id: str
    idempotency_key: str
    cloud: str
    command: str
    payload: dict[str, Any]
    metadata: AsyncPropagationMetadata
    version: str = "v1"
    kind: Literal["critical"] = "critical"


@dataclass(frozen=True)
class SinkEffect:
    cloud: str
    event: str
    payload: dict[str, Any]
    requires_consent: bool = True
    kind: Literal["sink"] = "sink"


Effect = CriticalEffect | SinkEffect


@dataclass
class PendingObligation:
    id: str
    cloud: str
    command: str
    payload: dict[str, Any]
    idempotency_key: str
    version: str
    created_at_step: int
    status: Literal["pending", "settled", "compensated"] = "pending"
    attempts: int = 1


@dataclass(frozen=True)
class PolicyDecision:
    effect: Literal["permit", "forbid"]
    reason: str


@dataclass(frozen=True)
class LawDefinition(Generic[W]):
    name: str
    kind: LawKind
    description: str
    check: Callable[[W], bool | str]


@dataclass(frozen=True)
class McpWidgetManifest:
    id: str
    resource_uri: str
    mime_type: str
    allowed_domains: tuple[str, ...]
    canonical_states: tuple[str, ...]
    has_text_fallback: bool
