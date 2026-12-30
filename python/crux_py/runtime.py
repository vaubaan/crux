"""Crux v3.0 Declarative Micro-Kernel for Python.

Provides the flat Composition Root (`create_crux_app` / `CruxApp`) and enforced
4-stage command dispatcher (Policy Gate -> Sync -> Effect Scrubbing -> Automatic
Redaction) using only the Python standard library.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field, replace
import inspect
from typing import Any, Callable, Generic, Literal, Mapping, Sequence, TypeVar

from .adversarial import adversarial_principals, audit_adversarial_coverage
from .core_types import (
    ConsentFlags,
    DataClassification,
    Effect,
    ExecutionContext,
    LawDefinition,
    LawKind,
    PolicyDecision,
    Principal,
    SinkEffect,
)
from .dst_engine import (
    FaultMode,
    SimulatableSystem,
    canonical_fingerprint,
    run_dst_verification,
)

S = TypeVar("S")

_CLASSIFICATION_RANK: dict[str, int] = {
    "public": 0,
    "internal": 1,
    "pii": 2,
    "secret": 3,
}

_ALL_SCOPES: tuple[str, ...] = (
    "courses:read",
    "courses:write",
    "courses:delete",
    "billing:read",
    "billing:refund",
    "tickets:write",
    "excel:run",
    "gdpr:erase",
)


@dataclass(frozen=True)
class CloudDefinition:
    """Declarative specification for an external cloud boundary and field schema."""

    name: str
    label: str
    fields: dict[str, DataClassification]
    operations: tuple[str, ...]


@dataclass(frozen=True)
class PolicyDefinition:
    """Declarative authorization policy covering a fixed set of actions."""

    actions: tuple[str, ...]
    evaluate: Callable[[Principal, str, str], PolicyDecision]


@dataclass(frozen=True)
class SyncStepResult(Generic[S]):
    """Outcome produced by a pure sync handler before effect scrubbing."""

    status: Literal["applied", "denied", "deduped"]
    reason: str
    next_state: S
    effects: tuple[Effect, ...] = ()
    telemetry: tuple[dict[str, Any], ...] = ()


@dataclass(frozen=True)
class SyncDefinition(Generic[S]):
    """Declarative registration binding an action name to a pure sync function."""

    action: str
    description: str
    run: Callable[[S, dict[str, Any], ExecutionContext], SyncStepResult[S]]


@dataclass(frozen=True)
class WidgetDefinition:
    """Declarative MCP widget manifest with CSP allowlist and text fallback."""

    uri: str
    title: str
    allowed_domains: tuple[str, ...]
    has_text_fallback: bool
    render_text_fallback: Callable[[Any], str]


@dataclass(frozen=True)
class DispatchResult(Generic[S]):
    """Final result returned by `CruxApp.dispatch` after all 4 stages complete."""

    status: Literal["applied", "denied", "deduped"]
    reason: str
    next_state: S
    effects: tuple[Effect, ...]
    redacted_telemetry: tuple[dict[str, Any], ...]


def define_cloud(
    *,
    name: str,
    fields: Mapping[str, DataClassification],
    operations: Sequence[str],
    label: str | None = None,
) -> CloudDefinition:
    """Construct an immutable `CloudDefinition` from a field classification map."""
    return CloudDefinition(
        name=name,
        label=label or name,
        fields=dict(fields),
        operations=tuple(operations),
    )


def define_policy(
    *,
    actions: Sequence[str],
    evaluate: Callable[[Principal, str, str], PolicyDecision],
) -> PolicyDefinition:
    """Construct an immutable `PolicyDefinition` for the given action set."""
    return PolicyDefinition(actions=tuple(actions), evaluate=evaluate)


def define_law(
    *,
    id: str,
    kind: LawKind,
    statement: str,
    holds: Callable[[S], bool | str],
) -> LawDefinition[S]:
    """Construct a `LawDefinition` invariant checked during Chaos DST."""
    return LawDefinition(name=id, kind=kind, description=statement, check=holds)


def define_sync(
    *,
    action: str,
    run: Callable[[S, dict[str, Any], ExecutionContext], SyncStepResult[S]],
    description: str | None = None,
) -> SyncDefinition[S]:
    """Construct an immutable `SyncDefinition` binding an action to a pure handler."""
    return SyncDefinition(
        action=action,
        description=description or action,
        run=run,
    )


def define_widget(
    *,
    uri: str,
    title: str,
    allowed_domains: Sequence[str],
    has_text_fallback: bool,
    render_text_fallback: Callable[[Any], str],
) -> WidgetDefinition:
    """Construct an immutable `WidgetDefinition` with CSP domains and text fallback."""
    return WidgetDefinition(
        uri=uri,
        title=title,
        allowed_domains=tuple(allowed_domains),
        has_text_fallback=has_text_fallback,
        render_text_fallback=render_text_fallback,
    )


def redact_with_schema(
    payload: Mapping[str, Any],
    schema: Mapping[str, DataClassification],
) -> dict[str, Any]:
    """Redact payload fields fail-closed according to a merged field schema.

    Fields missing from `schema` default to `"pii"` so undeclared sensitive data
    is never emitted raw to sinks or telemetry.
    """
    redacted: dict[str, Any] = {}
    for key, value in payload.items():
        level = schema.get(key, "pii")
        if level == "secret":
            redacted[key] = "[REDACTED_SECRET]"
        elif level == "pii":
            if isinstance(value, str):
                redacted[key] = f"[REDACTED_PII:{len(value)}ch]"
            else:
                redacted[key] = "[REDACTED_PII]"
        else:
            redacted[key] = value
    return redacted


def _canonical_actors(org_id: str) -> list[dict[str, Any]]:
    """Build the 11 canonical trusted and adversarial principals for policy audits."""
    adv = adversarial_principals(org_id)
    return [
        {
            "id": "owner",
            "label": "Owner (User)",
            "group": "trusted",
            "principal": Principal(
                actor="user",
                user_id="u_owner",
                org_id=org_id,
                role="owner",
            ),
        },
        {
            "id": "approvedAgent",
            "label": "Approved Agent",
            "group": "trusted",
            "principal": Principal(
                actor="agent",
                agent_id="agent_approved",
                delegated_by="u_owner",
                org_id=org_id,
                scopes=_ALL_SCOPES,
                approval_token="human-ok-approved",
            ),
        },
        {
            "id": "verifiedWebhook",
            "label": "Verified Webhook",
            "group": "trusted",
            "principal": Principal(
                actor="webhook",
                provider="stripe",
                verified_signature=True,
            ),
        },
        {
            "id": "system",
            "label": "System Reconciler",
            "group": "trusted",
            "principal": Principal(actor="system", job="reconciler"),
        },
        {
            "id": "crossTenantAttacker",
            "label": "Cross-Tenant Attacker",
            "group": "adversarial",
            "principal": adv.cross_tenant_attacker,
        },
        {
            "id": "readOnlyViewer",
            "label": "Read-Only Viewer",
            "group": "adversarial",
            "principal": adv.read_only_viewer,
        },
        {
            "id": "unapprovedAgent",
            "label": "Unapproved Agent",
            "group": "adversarial",
            "principal": adv.unapproved_agent,
        },
        {
            "id": "blankTokenAgent",
            "label": "Blank-Token Agent",
            "group": "adversarial",
            "principal": adv.blank_token_agent,
        },
        {
            "id": "wrongScopeAgent",
            "label": "Wrong-Scope Agent",
            "group": "adversarial",
            "principal": adv.wrong_scope_agent,
        },
        {
            "id": "unverifiedWebhook",
            "label": "Unverified Webhook",
            "group": "adversarial",
            "principal": adv.unverified_webhook,
        },
        {
            "id": "wrongProviderWebhook",
            "label": "Wrong-Provider Webhook",
            "group": "adversarial",
            "principal": adv.wrong_provider_webhook,
        },
    ]


@dataclass
class CruxApp(Generic[S]):
    """Flat Composition Root enforcing the 4-stage Crux command dispatch pipeline.

    Stages executed on every `dispatch()` call:
    1. Policy Gate — deny unauthorized principals before any sync runs.
    2. Sync Execution — invoke the registered pure state transition handler.
    3. Effect Scrubbing — redact sink payloads and enforce declared cloud scope.
    4. Automatic Redaction — emit fail-closed redacted telemetry records.
    """

    name: str
    target_org_id: str
    clouds: tuple[CloudDefinition, ...]
    policy: PolicyDefinition
    syncs: tuple[SyncDefinition[S], ...]
    laws: tuple[LawDefinition[S], ...]
    widgets: tuple[WidgetDefinition, ...]
    init_state: Callable[[], S]
    execute_effect: Callable[[Effect, S, frozenset[str]], None] | None = None
    reconcile: Callable[[S, int], int] | None = None
    is_settled: Callable[[S], bool] | None = None
    field_schema: dict[str, DataClassification] = field(init=False)
    _sync_map: dict[str, SyncDefinition[S]] = field(init=False, repr=False)
    _declared_clouds: frozenset[str] = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self.field_schema = self._merge_field_schemas(self.clouds)
        self._sync_map = {sync.action: sync for sync in self.syncs}
        self._declared_clouds = frozenset(cloud.name for cloud in self.clouds)

    @staticmethod
    def _merge_field_schemas(
        clouds: Sequence[CloudDefinition],
    ) -> dict[str, DataClassification]:
        """Merge cloud field schemas, always preserving the strictest classification."""
        merged: dict[str, DataClassification] = {}
        for cloud in clouds:
            for field_name, level in cloud.fields.items():
                prev = merged.get(field_name)
                if prev is None or _CLASSIFICATION_RANK[level] > _CLASSIFICATION_RANK[prev]:
                    merged[field_name] = level
        return merged

    def _denied_result(
        self,
        ctx: ExecutionContext,
        action: str,
        reason: str,
        payload: Mapping[str, Any],
        state: S,
    ) -> DispatchResult[S]:
        """Build a fail-closed denied `DispatchResult` with redacted audit telemetry."""
        telemetry_entry = {
            "source": "dispatch",
            "event": action,
            "trace_id": ctx.trace_id,
            "actor": ctx.principal.actor,
            "status": "denied",
            "payload": redact_with_schema(payload, self.field_schema),
        }
        return DispatchResult(
            status="denied",
            reason=reason,
            next_state=state,
            effects=(),
            redacted_telemetry=(telemetry_entry,),
        )

    def _execute_and_redact_effects(
        self,
        ctx: ExecutionContext,
        action: str,
        step_res: SyncStepResult[S],
        payload: Mapping[str, Any],
        runner: Callable[[Effect, S, frozenset[str]], None] | None,
    ) -> tuple[tuple[Effect, ...], tuple[dict[str, Any], ...]]:
        """Scrub sink effects, run scoped effect executors, and redact all telemetry."""
        telemetry: list[dict[str, Any]] = [
            {
                "source": "dispatch",
                "event": action,
                "trace_id": ctx.trace_id,
                "actor": ctx.principal.actor,
                "status": step_res.status,
                "payload": redact_with_schema(payload, self.field_schema),
            }
        ]
        safe_effects: list[Effect] = []

        for effect in step_res.effects:
            if isinstance(effect, SinkEffect):
                safe_effect: Effect = replace(
                    effect,
                    payload=redact_with_schema(effect.payload, self.field_schema),
                )
            else:
                safe_effect = effect

            safe_effects.append(safe_effect)

            if isinstance(safe_effect, SinkEffect):
                telemetry.append(
                    {
                        "source": "sink",
                        "event": safe_effect.event,
                        "trace_id": ctx.trace_id,
                        "actor": ctx.principal.actor,
                        "status": step_res.status,
                        "payload": safe_effect.payload,
                    }
                )

            if runner is not None:
                if safe_effect.cloud not in self._declared_clouds:
                    raise ValueError(
                        f'Undeclared cloud "{safe_effect.cloud}" in effect '
                        f'for action "{action}".'
                    )
                runner(safe_effect, step_res.next_state, self._declared_clouds)

        for entry in step_res.telemetry:
            telemetry.append(
                {
                    "source": "telemetry",
                    "event": action,
                    "trace_id": ctx.trace_id,
                    "actor": ctx.principal.actor,
                    "status": step_res.status,
                    "payload": redact_with_schema(entry, self.field_schema),
                }
            )

        return tuple(safe_effects), tuple(telemetry)

    def dispatch(
        self,
        ctx: ExecutionContext,
        action: str,
        target_org_id: str,
        payload: dict[str, Any],
        state: S,
        execute_effect: Callable[[Effect, S, frozenset[str]], None] | None = None,
    ) -> DispatchResult[S]:
        """Run a command through Policy Gate, Sync, Effect Scrubbing, and Redaction."""
        decision = self.policy.evaluate(ctx.principal, action, target_org_id)
        if decision.effect != "permit":
            return self._denied_result(ctx, action, decision.reason, payload, state)

        sync = self._sync_map.get(action)
        if sync is None:
            return self._denied_result(ctx, action, "unregistered_action", payload, state)

        step_res = sync.run(state, payload, ctx)
        runner = execute_effect if execute_effect is not None else self.execute_effect
        safe_effects, telemetry = self._execute_and_redact_effects(
            ctx,
            action,
            step_res,
            payload,
            runner,
        )
        return DispatchResult(
            status=step_res.status,
            reason=step_res.reason,
            next_state=step_res.next_state,
            effects=safe_effects,
            redacted_telemetry=telemetry,
        )

    def evaluate_policy_matrix(self, target_org_id: str | None = None) -> dict[str, Any]:
        """Evaluate every declared action against all 11 canonical principals."""
        org_id = target_org_id or self.target_org_id
        actors = _canonical_actors(org_id)
        rows: list[dict[str, Any]] = []
        for action in self.policy.actions:
            cells: list[dict[str, Any]] = []
            for actor in actors:
                decision = self.policy.evaluate(actor["principal"], action, org_id)
                cells.append(
                    {
                        "actorId": actor["id"],
                        "effect": decision.effect,
                        "reason": decision.reason,
                    }
                )
            rows.append({"action": action, "cells": cells})

        serialized_actors = [
            {
                "id": actor["id"],
                "label": actor["label"],
                "group": actor["group"],
                "principal": asdict(actor["principal"]),
            }
            for actor in actors
        ]
        return {
            "targetOrgId": org_id,
            "actors": serialized_actors,
            "rows": rows,
        }

    def _build_dst_system(
        self,
        probes: list[dict[str, Any]],
    ) -> SimulatableSystem[S, dict[str, Any]]:
        """Wrap this app in a `SimulatableSystem` driven by canonical actor probes."""

        def step_fn(
            world: S,
            action_probe: dict[str, Any],
            _fault_mode: FaultMode,
        ) -> tuple[str, str | None]:
            principal: Principal = action_probe["principal"]
            ctx = ExecutionContext(
                trace_id="tr_dst",
                causation_id="c_dst",
                principal=principal,
                org_id=principal.org_id,
                consent_flags=ConsentFlags(analytics=False),
                env="dst",
            )
            res = self.dispatch(ctx, action_probe["action"], self.target_org_id, {}, world)
            return f"{res.status}:{res.reason}", None

        return SimulatableSystem(
            name=self.name,
            init_world=self.init_state,
            generate_actions=lambda _w: probes,
            describe_action=lambda probe: probe["label"],
            step=step_fn,
            reconcile=self.reconcile or (lambda _w, _ticks=6: 0),
            is_settled=self.is_settled or (lambda _w: True),
            observable_summary=lambda world: canonical_fingerprint(world)[:120],
            laws=self.laws,
        )

    @staticmethod
    def _count_law_lines(fn: Callable[..., Any]) -> int:
        """Count non-empty source lines in a law check callable, defaulting to 1."""
        if not hasattr(fn, "__code__"):
            return 1
        try:
            source = inspect.getsource(fn)
        except (OSError, TypeError):
            return 1
        return sum(1 for line in source.splitlines() if line.strip())

    def export_board_snapshot(self, seeds: int = 40) -> dict[str, Any]:
        """Export a Crux Review Board JSON-ready snapshot with matrix, DST, and laws."""
        matrix = self.evaluate_policy_matrix(self.target_org_id)
        actors = _canonical_actors(self.target_org_id)
        probes = [
            {
                "label": f"{actor['id']}.{action}",
                "principal": actor["principal"],
                "action": action,
            }
            for action in self.policy.actions
            for actor in actors
        ]
        adv_cov = audit_adversarial_coverage(probes, self.target_org_id)
        dst_sys = self._build_dst_system(probes)
        dst_rep = run_dst_verification(dst_sys, seeds=seeds, max_steps_per_seed=10)
        sample_state = self.init_state()

        law_summaries: list[dict[str, Any]] = []
        for law in self.laws:
            law_passed = dst_rep.passed or (
                dst_rep.first_failure is not None
                and dst_rep.first_failure.law_name != law.name
            )
            law_summaries.append(
                {
                    "id": law.name,
                    "kind": law.kind,
                    "statement": law.description,
                    "passed": law_passed,
                    "survivalRate": 100.0 if law_passed else dst_rep.chaos_survival_rate,
                    "sourceLines": self._count_law_lines(law.check),
                }
            )

        return {
            "cruxVersion": "3.0.0",
            "appName": self.name,
            "targetOrgId": self.target_org_id,
            "clouds": [
                {
                    "name": cloud.name,
                    "label": cloud.label,
                    "fields": cloud.fields,
                    "operations": list(cloud.operations),
                }
                for cloud in self.clouds
            ],
            "syncs": [
                {"action": sync.action, "description": sync.description}
                for sync in self.syncs
            ],
            "widgets": [
                {
                    "uri": widget.uri,
                    "title": widget.title,
                    "allowedDomains": list(widget.allowed_domains),
                    "hasTextFallback": widget.has_text_fallback,
                    "sampleTextFallback": widget.render_text_fallback(sample_state),
                }
                for widget in self.widgets
            ],
            "laws": law_summaries,
            "policyMatrix": matrix,
            "dstReport": asdict(dst_rep),
            "adversarialCoverage": asdict(adv_cov),
        }


def create_crux_app(
    *,
    name: str,
    clouds: Sequence[CloudDefinition],
    policy: PolicyDefinition,
    syncs: Sequence[SyncDefinition[S]],
    laws: Sequence[LawDefinition[S]],
    widgets: Sequence[WidgetDefinition],
    init_state: Callable[[], S],
    target_org_id: str = "orgA",
    execute_effect: Callable[[Effect, S, frozenset[str]], None] | None = None,
    reconcile: Callable[[S, int], int] | None = None,
    is_settled: Callable[[S], bool] | None = None,
) -> CruxApp[S]:
    """Assemble a `CruxApp` composition root from declarative Crux definitions."""
    return CruxApp(
        name=name,
        target_org_id=target_org_id,
        clouds=tuple(clouds),
        policy=policy,
        syncs=tuple(syncs),
        laws=tuple(laws),
        widgets=tuple(widgets),
        init_state=init_state,
        execute_effect=execute_effect,
        reconcile=reconcile,
        is_settled=is_settled,
    )
