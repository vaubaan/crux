/**
 * Python 6-folder Post-AI Normal Form starter template for `crux init --lang python`.
 */
import { writeFileEnsureDir } from './shared.js';

function buildPythonRuntimeSource(): string {
  return `"""Zero-dependency Crux v3.0 micro-kernel mirror (swap to crux_py.runtime when installed)."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Sequence


@dataclass(frozen=True)
class CloudDefinition:
    name: str
    label: str
    fields: dict[str, str]
    operations: tuple[str, ...]


@dataclass(frozen=True)
class PolicyDefinition:
    actions: tuple[str, ...]
    evaluate: Callable[[str, str, str], tuple[str, str]]


@dataclass(frozen=True)
class LawDef:
    id: str
    kind: str
    statement: str
    holds: Callable[[Any], bool | str]


@dataclass(frozen=True)
class SyncStepResult:
    status: str
    reason: str
    next_state: Any
    effects: tuple[dict[str, Any], ...] = ()


@dataclass(frozen=True)
class SyncDef:
    action: str
    description: str
    run: Callable[[Any, dict[str, Any]], SyncStepResult]


@dataclass(frozen=True)
class WidgetDef:
    uri: str
    title: str
    allowed_domains: tuple[str, ...]
    has_text_fallback: bool
    render_text_fallback: Callable[[Any], str]


def define_cloud(
    *,
    name: str,
    fields: Mapping[str, str],
    operations: Sequence[str],
    label: str | None = None,
) -> CloudDefinition:
    return CloudDefinition(
        name=name,
        label=label or name,
        fields=dict(fields),
        operations=tuple(operations),
    )


def define_policy(
    *,
    actions: Sequence[str],
    evaluate: Callable[[str, str, str], tuple[str, str]],
) -> PolicyDefinition:
    return PolicyDefinition(actions=tuple(actions), evaluate=evaluate)


def define_law(
    *,
    id: str,
    kind: str,
    statement: str,
    holds: Callable[[Any], bool | str],
) -> LawDef:
    return LawDef(id=id, kind=kind, statement=statement, holds=holds)


def define_sync(
    *,
    action: str,
    run: Callable[[Any, dict[str, Any]], SyncStepResult],
    description: str | None = None,
) -> SyncDef:
    return SyncDef(action=action, description=description or action, run=run)


def define_widget(
    *,
    uri: str,
    title: str,
    allowed_domains: Sequence[str],
    has_text_fallback: bool,
    render_text_fallback: Callable[[Any], str],
) -> WidgetDef:
    return WidgetDef(
        uri=uri,
        title=title,
        allowed_domains=tuple(allowed_domains),
        has_text_fallback=has_text_fallback,
        render_text_fallback=render_text_fallback,
    )


@dataclass
class CruxApp:
    name: str
    clouds: tuple[CloudDefinition, ...]
    policy: PolicyDefinition
    syncs: tuple[SyncDef, ...]
    laws: tuple[LawDef, ...]
    widgets: tuple[WidgetDef, ...]
    init_state: Callable[[], Any]
    _sync_map: dict[str, SyncDef] = field(init=False)
    _schema: dict[str, str] = field(init=False)

    def __post_init__(self) -> None:
        self._sync_map = {s.action: s for s in self.syncs}
        self._schema = {k: v for c in self.clouds for k, v in c.fields.items()}

    def _redact(self, payload: dict[str, Any]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for k, v in payload.items():
            lvl = self._schema.get(k, "pii")
            if lvl == "secret":
                out[k] = "[REDACTED_SECRET]"
            elif lvl == "pii":
                out[k] = f"[REDACTED_PII:{len(v)}ch]" if isinstance(v, str) else "[REDACTED_PII]"
            else:
                out[k] = v
        return out

    def dispatch(
        self,
        actor: str,
        action: str,
        target_org_id: str,
        payload: dict[str, Any],
        state: Any,
    ) -> dict[str, Any]:
        effect, reason = self.policy.evaluate(actor, action, target_org_id)
        if effect != "permit":
            return {
                "status": "denied",
                "reason": reason,
                "next_state": state,
                "redacted_telemetry": [self._redact(payload)],
            }
        sync = self._sync_map.get(action)
        if sync is None:
            return {
                "status": "denied",
                "reason": "unregistered_action",
                "next_state": state,
                "redacted_telemetry": [self._redact(payload)],
            }
        res = sync.run(state, payload)
        return {
            "status": res.status,
            "reason": res.reason,
            "next_state": res.next_state,
            "redacted_telemetry": [self._redact(payload)],
        }


def create_crux_app(
    *,
    name: str,
    clouds: Sequence[CloudDefinition],
    policy: PolicyDefinition,
    syncs: Sequence[SyncDef],
    laws: Sequence[LawDef],
    widgets: Sequence[WidgetDef],
    init_state: Callable[[], Any],
) -> CruxApp:
    return CruxApp(
        name=name,
        clouds=tuple(clouds),
        policy=policy,
        syncs=tuple(syncs),
        laws=tuple(laws),
        widgets=tuple(widgets),
        init_state=init_state,
    )
`;
}

export function bootstrapPython(
  resolved: string,
  name: string,
  filesCreated: string[],
): void {
  const pkg = name.replace(/[^a-zA-Z0-9_]/g, '_');

  writeFileEnsureDir(
    resolved,
    'pyproject.toml',
    `[project]
name = "${pkg}"
version = "0.1.0"
requires-python = ">=3.12"
description = "Crux Post-AI Normal Form Python service (6 folders, zero runtime bloat)"
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/platform/secrets.py',
    `"""Sole authorized os.environ access point in this Python repo (enforced by ARCH-001)."""
import os


def load_scoped_secrets(env: str) -> dict[str, str]:
    if env == "dst":
        return {"stripe_key": "fake", "supabase_anon_key": "fake"}
    return {
        "stripe_key": os.environ.get("STRIPE_RESTRICTED_KEY", ""),
        "supabase_anon_key": os.environ.get("SUPABASE_ANON_KEY", ""),
    }
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/platform/telemetry.py',
    `"""Schema-driven PII/secret redactor."""
from typing import Any


def redact(payload: dict[str, Any], schema: dict[str, str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in payload.items():
        level = schema.get(k, "pii")
        if level == "secret":
            out[k] = "[REDACTED_SECRET]"
        elif level == "pii":
            out[k] = "[REDACTED_PII]"
        else:
            out[k] = v
    return out
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/contract.py',
    `"""Stripe Cloud contract with mandatory FIELD_CLASSIFICATIONS."""
FIELD_CLASSIFICATIONS = {
    "customer_id": "internal",
    "user_id": "internal",
    "org_id": "internal",
    "email": "pii",
    "api_key": "secret",
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/fake.py',
    `from dataclasses import dataclass, field


@dataclass
class FakeStripeState:
    subscriptions: dict[str, str] = field(default_factory=dict)
    applied_idempotency_keys: set[str] = field(default_factory=set)
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/adapter.py',
    `"""Real Stripe SDK adapter — receives scoped credentials from platform/secrets.py only."""


def fetch_subscription(_api_key: str, _customer_id: str) -> dict[str, str]:
    return {"status": "ambiguous_timeout"}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/domain/policies.py',
    `"""Default-deny pure authorization policy engine."""


def can_mutate(
    actor: str,
    actor_org: str,
    target_org: str,
    sensitive: bool,
    has_approval: bool = False,
) -> bool:
    if actor == "system":
        return True
    if actor == "webhook":
        return True
    if actor_org != target_org:
        return False
    if actor == "agent":
        return has_approval if sensitive else True
    return actor == "user"
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/syncs/billing.py',
    `"""Pure deterministic Python sync (zero print, zero os.environ, zero I/O, zero time.time)."""
from src.domain.policies import can_mutate


def on_stripe_subscription_changed(
    pro_access: dict[str, bool],
    processed_events: set[str],
    event_id: str,
    user_id: str,
    org_id: str,
    status: str,
) -> str:
    if not can_mutate("webhook", org_id, org_id, False):
        return "denied"
    if event_id in processed_events:
        return "deduped"
    processed_events.add(event_id)
    pro_access[user_id] = status == "active"
    return "applied"
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/laws/billing.py',
    `"""Human surface of truth: safety invariant."""


def check_access_matches_stripe(
    pro_access: dict[str, bool],
    stripe_subs: dict[str, str],
) -> bool | str:
    for uid, st in stripe_subs.items():
        if bool(pro_access.get(uid, False)) != (st == "active"):
            return f"Drift for {uid}"
    return True
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/harness.py',
    `"""Starter Python DST & Behavioral Diff Harness (Crux v3.0).

- Auto-derived state fingerprint via \`canonical_fingerprint(world)\`.
- Batteries-included Adversarial Pack via \`crux_py\`.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from src.clouds.stripe.fake import FakeStripeState
from src.laws.billing import check_access_matches_stripe
from src.syncs.billing import on_stripe_subscription_changed


@dataclass
class StarterWorld:
    pro_access: dict[str, bool] = field(default_factory=dict)
    processed_events: set[str] = field(default_factory=set)
    stripe: FakeStripeState = field(default_factory=FakeStripeState)
    step_counter: int = 0


def run_smoke_step(world: StarterWorld, status: str) -> str:
    world.step_counter += 1
    world.stripe.subscriptions["u1"] = status
    outcome = on_stripe_subscription_changed(
        world.pro_access,
        world.processed_events,
        f"evt_{world.step_counter}",
        "u1",
        "orgA",
        status,
    )
    verdict = check_access_matches_stripe(world.pro_access, world.stripe.subscriptions)
    if verdict is not True:
        raise AssertionError(str(verdict))
    return outcome
`,
    filesCreated,
  );

  writeFileEnsureDir(resolved, 'src/platform/runtime.py', buildPythonRuntimeSource(), filesCreated);

  writeFileEnsureDir(
    resolved,
    'src/surface/widgets/excel_inspector_widget.py',
    `"""MCP App (SEP-1865) stateless widget manifest with zero external network domains."""
EXCEL_INSPECTOR_WIDGET = {
    "id": "excel-inspector",
    "resource_uri": "ui://excel-inspector",
    "mime_type": "text/html;profile=mcp-app",
    "allowed_domains": [],
    "canonical_states": ["idle", "pending", "settled", "rejected", "ambiguous_timeout"],
    "has_text_fallback": True,
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/app.py',
    `"""Crux v3.0 Composition Root (src/app.py). All surface calls route through app.dispatch."""
from __future__ import annotations

from typing import Any

from src.clouds.stripe.contract import FIELD_CLASSIFICATIONS as STRIPE_FIELDS
from src.domain.policies import can_mutate
from src.harness import StarterWorld
from src.laws.billing import check_access_matches_stripe
from src.platform.runtime import (
    SyncStepResult,
    create_crux_app,
    define_cloud,
    define_law,
    define_policy,
    define_sync,
    define_widget,
)
from src.surface.widgets.excel_inspector_widget import EXCEL_INSPECTOR_WIDGET
from src.syncs.billing import on_stripe_subscription_changed


def _sync_stripe(world: StarterWorld, payload: dict[str, Any]) -> SyncStepResult:
    world.step_counter += 1
    status = str(payload.get("status", "active"))
    outcome = on_stripe_subscription_changed(
        world.pro_access,
        world.processed_events,
        str(payload.get("event_id", f"evt_{world.step_counter}")),
        str(payload.get("user_id", "u1")),
        str(payload.get("org_id", "orgA")),
        status,
    )
    return SyncStepResult(status=outcome, reason=f"stripe_{status}", next_state=world)


def _eval_policy(actor: str, _action: str, target_org: str) -> tuple[str, str]:
    if can_mutate(actor, target_org, target_org, False):
        return ("permit", "policy_permitted")
    return ("forbid", "policy_denied")


def create_app():
    return create_crux_app(
        name="${name}",
        clouds=(
            define_cloud(
                name="stripe",
                label="Stripe Billing",
                fields=STRIPE_FIELDS,
                operations=("fetch_subscription",),
            ),
        ),
        policy=define_policy(actions=("webhook.stripe",), evaluate=_eval_policy),
        syncs=(
            define_sync(
                action="webhook.stripe",
                description="Sync Stripe subscription",
                run=_sync_stripe,
            ),
        ),
        laws=(
            define_law(
                id="access_matches_stripe",
                kind="safety",
                statement="Local pro access matches Stripe.",
                holds=lambda w: check_access_matches_stripe(
                    w.pro_access, w.stripe.subscriptions
                ),
            ),
        ),
        widgets=(
            define_widget(
                uri=str(EXCEL_INSPECTOR_WIDGET["resource_uri"]),
                title="Excel Inspector",
                allowed_domains=(),
                has_text_fallback=True,
                render_text_fallback=lambda _w: "Excel Inspector ready.",
            ),
        ),
        init_state=StarterWorld,
    )


app = create_app()
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/surface/mcp_handler.py',
    `"""ARCH-010 compliant Python surface entrypoint: routes commands strictly via src.app."""
from __future__ import annotations

from typing import Any

from src.app import app


def handle_surface_command(
    actor: str,
    action: str,
    target_org_id: str,
    payload: dict[str, Any],
    state: Any,
) -> dict[str, Any]:
    return app.dispatch(actor, action, target_org_id, payload, state)
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    '.github/workflows/post-ai-ci.yml',
    `name: Post-AI Verification Gates (Python)
on: [pull_request, merge_group]
jobs:
  gates:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      - run: python3 -m unittest discover -s tests -v
`,
    filesCreated,
  );
}
