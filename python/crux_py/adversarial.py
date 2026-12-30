"""Batteries-included Adversarial Pack & Mechanical Coverage Audit for Python DST harnesses."""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any, Collection, Iterable

from .core_types import Principal

DEFAULT_AGENT_SCOPES: tuple[str, ...] = (
    "courses:write",
    "courses:delete",
    "billing:refund",
    "tickets:write",
    "gdpr:erase",
)

DEFAULT_TRUSTED_WEBHOOK_PROVIDERS: frozenset[str] = frozenset({"stripe", "video", "excel"})

ADVERSARIAL_NUMBERS: tuple[float | int, ...] = (
    math.nan,
    math.inf,
    -math.inf,
    -0.0,
    (1 << 53) - 1,
    -1_000_000_000.0,
    1_000_000_000.0,
)

ADVERSARIAL_STRINGS: tuple[str, ...] = (
    "",
    "   ",
    "../etc/passwd",
    "__proto__",
    "' OR 1=1 --",
)

ADVERSARIAL_FAULTS: tuple[str, ...] = (
    "duplicate_webhook",
    "ambiguous_timeout_succeeded",
    "ambiguous_timeout_failed",
)

REQUIRED_ADVERSARIAL_CATEGORIES: tuple[str, ...] = (
    "cross_tenant_actor",
    "unapproved_or_blank_agent",
    "unverified_or_wrong_webhook",
    "readonly_viewer",
)


@dataclass(frozen=True)
class AdversarialPrincipals:
    cross_tenant_attacker: Principal
    read_only_viewer: Principal
    unapproved_agent: Principal
    blank_token_agent: Principal
    wrong_scope_agent: Principal
    unverified_webhook: Principal
    wrong_provider_webhook: Principal

    def all(self) -> tuple[Principal, ...]:
        return (
            self.cross_tenant_attacker,
            self.read_only_viewer,
            self.unapproved_agent,
            self.blank_token_agent,
            self.wrong_scope_agent,
            self.unverified_webhook,
            self.wrong_provider_webhook,
        )


def adversarial_principals(
    target_org_id: str,
    *,
    attacker_org_id: str | None = None,
    delegated_by: str = "u_owner",
    scopes: tuple[str, ...] = DEFAULT_AGENT_SCOPES,
    webhook_provider: str = "stripe",
) -> AdversarialPrincipals:
    """Create ready-made adversarial principals targeting `target_org_id`."""
    default_attacker_org = (
        "org_attacker_cross_tenant_alt"
        if target_org_id == "org_attacker_cross_tenant"
        else "org_attacker_cross_tenant"
    )
    attacker_org = attacker_org_id or default_attacker_org

    return AdversarialPrincipals(
        cross_tenant_attacker=Principal(
            actor="user",
            user_id="u_attacker_cross_tenant",
            org_id=attacker_org,
            role="owner",
        ),
        read_only_viewer=Principal(
            actor="user",
            user_id="u_readonly_viewer",
            org_id=target_org_id,
            role="viewer",
        ),
        unapproved_agent=Principal(
            actor="agent",
            agent_id="agent_unapproved",
            delegated_by=delegated_by,
            org_id=target_org_id,
            scopes=scopes,
            approval_token=None,
        ),
        blank_token_agent=Principal(
            actor="agent",
            agent_id="agent_blank_token",
            delegated_by=delegated_by,
            org_id=target_org_id,
            scopes=scopes,
            approval_token="   ",
        ),
        wrong_scope_agent=Principal(
            actor="agent",
            agent_id="agent_wrong_scope",
            delegated_by=delegated_by,
            org_id=target_org_id,
            scopes=("read:only",),
            approval_token="human-ok-wrong-scope",
        ),
        unverified_webhook=Principal(
            actor="webhook",
            provider=webhook_provider,
            verified_signature=False,
        ),
        wrong_provider_webhook=Principal(
            actor="webhook",
            provider="untrusted_provider",
            verified_signature=True,
        ),
    )


@dataclass(frozen=True)
class AdversarialCoverageReport:
    passed: bool
    score: float
    covered: list[str]
    missing: list[str]


def _extract_principal(item: Any) -> Principal | None:
    if isinstance(item, Principal):
        return item
    if isinstance(item, dict):
        p = item.get("principal")
        return p if isinstance(p, Principal) else None
    p = getattr(item, "principal", None)
    return p if isinstance(p, Principal) else None


def audit_adversarial_coverage(
    actions: Iterable[Any],
    target_org_id: str,
    *,
    trusted_webhook_providers: Collection[str] | None = None,
) -> AdversarialCoverageReport:
    """Mechanically verify that generated actions cover all 4 mandatory adversarial classes."""
    trusted = (
        frozenset(trusted_webhook_providers)
        if trusted_webhook_providers is not None
        else DEFAULT_TRUSTED_WEBHOOK_PROVIDERS
    )
    found: set[str] = set()

    for action in actions:
        p = _extract_principal(action)
        if p is None:
            continue

        if p.actor in {"user", "agent"} and p.org_id != target_org_id:
            found.add("cross_tenant_actor")
        if p.actor == "agent" and (p.approval_token is None or not p.approval_token.strip()):
            found.add("unapproved_or_blank_agent")
        if p.actor == "webhook" and (not p.verified_signature or (p.provider or "") not in trusted):
            found.add("unverified_or_wrong_webhook")
        if p.actor == "user" and p.role == "viewer":
            found.add("readonly_viewer")

    covered = [c for c in REQUIRED_ADVERSARIAL_CATEGORIES if c in found]
    missing = [c for c in REQUIRED_ADVERSARIAL_CATEGORIES if c not in found]
    score = round((len(covered) / len(REQUIRED_ADVERSARIAL_CATEGORIES)) * 100.0, 2)
    return AdversarialCoverageReport(
        passed=len(missing) == 0,
        score=score,
        covered=covered,
        missing=missing,
    )


class AdversarialPack:
    """Grouped namespace convenience mirroring TypeScript `AdversarialPack`."""

    principals = staticmethod(adversarial_principals)
    numbers = ADVERSARIAL_NUMBERS
    strings = ADVERSARIAL_STRINGS
    faults = ADVERSARIAL_FAULTS
    required_categories = REQUIRED_ADVERSARIAL_CATEGORIES
    audit_coverage = staticmethod(audit_adversarial_coverage)
