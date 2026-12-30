"""Chaos DST, Reconciler, AdversarialPack (4/4), and CLI runner for ticket-box (Python)."""

from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parent.parent
CRUX_PY = ROOT.parent.parent / "python"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(CRUX_PY) not in sys.path:
    sys.path.insert(0, str(CRUX_PY))

from crux_py.adversarial import AdversarialPack
from crux_py.core_types import (
    ConsentFlags,
    DataClassification,
    Effect,
    ExecutionContext,
    PendingObligation,
    Principal,
    SinkEffect,
)
from crux_py.dst_engine import (
    FaultMode,
    SimulatableSystem,
    compute_behavioral_diff,
    elicit_ambiguous_scenarios,
    run_dst_verification,
)
from crux_py.runtime import (
    create_crux_app,
    define_cloud,
    define_policy,
    define_widget,
)
from src.clouds.notifications.contract import (
    FIELD_CLASSIFICATIONS as NOTIF_FIELDS,
    NOTIFICATIONS_OPERATIONS,
)
from src.clouds.notifications.fake import purge_notification_subject, record_notification
from src.clouds.payments.contract import (
    FIELD_CLASSIFICATIONS as PAYMENTS_FIELDS,
    PAYMENTS_OPERATIONS,
)
from src.clouds.payments.fake import apply_payments_command
from src.domain.box_office import TicketWorld
from src.domain.policies import TICKET_ACTIONS, evaluate_ticket_policy
from src.laws.ticket_laws import TICKET_LAWS
from src.platform.secrets import load_scoped_secrets
from src.platform.telemetry import emit_stderr, emit_stdout
from src.surface.widgets.box_office_widget import BOX_OFFICE_WIDGET, render_box_office_text
from src.syncs.ticket_syncs import TicketVariant, create_ticket_syncs

BUYERS: tuple[dict[str, str], ...] = (
    {"ticketId": "t1", "buyerId": "buyer_1", "buyerEmail": "alice@example.com"},
    {"ticketId": "t2", "buyerId": "buyer_2", "buyerEmail": "bob@example.com"},
    {"ticketId": "t3", "buyerId": "buyer_3", "buyerEmail": "carol@example.com"},
)


@dataclass(frozen=True)
class TicketHarnessAction:
    label: str
    principal: Principal
    action: str
    payload: dict[str, Any]
    target_org_id: str = "orgA"
    consent_analytics: bool = False
    prepare: Callable[[TicketWorld], None] | None = None


def init_world() -> TicketWorld:
    secrets = load_scoped_secrets("dst")
    return TicketWorld(
        known_sensitive_values=[secrets.webhook_secret, *(b["buyerEmail"] for b in BUYERS)],
    )


def _exec_critical_partner(world: TicketWorld, ob: PendingObligation) -> None:
    if ob.cloud == "payments":
        apply_payments_command(world.payments, ob.command, ob.idempotency_key, ob.payload)
    elif ob.cloud == "notifications" and ob.command == "purgeSubject":
        purge_notification_subject(world.notifications, str(ob.payload.get("buyerId", "")))


def execute_ticket_effect(
    effect: Effect,
    world: TicketWorld,
    _allowed_clouds: frozenset[str],
    fault_mode: FaultMode = "normal",
) -> str | None:
    if isinstance(effect, SinkEffect):
        tid = str(effect.payload.get("ticketId", ""))
        ticket = world.tickets.get(tid)
        buyer_id = ticket.buyer_id if ticket is not None else ""
        record_notification(
            world.notifications,
            effect.event,
            tid,
            buyer_id,
            str(effect.payload.get("orgId", world.event.org_id)),
            effect.payload,
        )
        return None

    ob = PendingObligation(
        id=effect.obligation_id,
        cloud=effect.cloud,
        command=effect.command,
        payload=dict(effect.payload),
        idempotency_key=effect.idempotency_key,
        version=effect.version,
        created_at_step=world.step_counter,
    )
    world.obligations.append(ob)

    if fault_mode == "ambiguous_timeout_succeeded":
        _exec_critical_partner(world, ob)
        return "ambiguous_timeout(partner_committed)"
    if fault_mode == "ambiguous_timeout_failed":
        return "ambiguous_timeout(partner_dropped)"
    _exec_critical_partner(world, ob)
    ob.status = "settled"
    return None


def reconcile_world(world: TicketWorld, max_ticks: int = 12) -> int:
    ticks = 0
    for ob in world.obligations:
        if ticks >= max_ticks:
            break
        if ob.status != "pending":
            continue
        ticks += 1
        ob.attempts += 1
        _exec_critical_partner(world, ob)
        ob.status = "settled"
    return ticks


def is_world_settled(world: TicketWorld) -> bool:
    return all(ob.status != "pending" for ob in world.obligations)


def observable_summary(world: TicketWorld) -> str:
    tickets = ",".join(f"{t.ticket_id}:{t.status}" for _, t in sorted(world.tickets.items()))
    pending_obs = sum(1 for ob in world.obligations if ob.status == "pending")
    return f"tickets=[{tickets}] pendingObs={pending_obs} notif={len(world.notifications.events)}"


_OWNER = Principal(actor="user", user_id="u_owner", org_id="orgA", role="owner")
_MEMBER = Principal(actor="user", user_id="u_member", org_id="orgA", role="member")
_APPROVED_AGENT = Principal(
    actor="agent",
    agent_id="agent_box",
    delegated_by="u_owner",
    org_id="orgA",
    scopes=("tickets:write", "billing:refund"),
    approval_token="human-ok-123",
)
_VERIFIED_WEBHOOK = Principal(actor="webhook", provider="stripe", verified_signature=True)
_SYSTEM_GDPR = Principal(actor="system", job="gdpr_purge")
_ADV = AdversarialPack.principals("orgA")


def _mark_charge(world: TicketWorld, ticket_id: str, new_status: str) -> None:
    ch = world.payments.charges.get(ticket_id)
    if ch is not None and ch.status == "pending":
        ch.status = new_status  # type: ignore[assignment]


def generate_ticket_actions(world: TicketWorld) -> list[TicketHarnessAction]:
    actions: list[TicketHarnessAction] = []
    reserve_actors = (_OWNER, _MEMBER, _APPROVED_AGENT)

    for idx, b in enumerate(BUYERS):
        if b["ticketId"] not in world.tickets and b["buyerId"] not in world.anonymized_buyers:
            actions.append(
                TicketHarnessAction(
                    label=f"reserve({b['ticketId']})",
                    principal=reserve_actors[idx],
                    action="ticket.reserve",
                    payload={**b, "orgId": "orgA"},
                    consent_analytics=True,
                )
            )

    for b in BUYERS:
        tid = b["ticketId"]
        ticket = world.tickets.get(tid)
        charge = world.payments.charges.get(tid)
        if charge is not None and charge.status == "pending":
            actions.append(
                TicketHarnessAction(
                    label=f"webhook.succeeded({tid})",
                    principal=_VERIFIED_WEBHOOK,
                    action="webhook.payment",
                    payload={
                        "eventId": f"wh_ok_{tid}_{world.step_counter}",
                        "ticketId": tid,
                        "chargeId": charge.charge_id,
                        "outcome": "succeeded",
                        "orgId": "orgA",
                    },
                    prepare=lambda w, t=tid: _mark_charge(w, t, "paid"),
                )
            )
            actions.append(
                TicketHarnessAction(
                    label=f"webhook.failed({tid})",
                    principal=_VERIFIED_WEBHOOK,
                    action="webhook.payment",
                    payload={
                        "eventId": f"wh_fail_{tid}_{world.step_counter}",
                        "ticketId": tid,
                        "chargeId": charge.charge_id,
                        "outcome": "failed",
                        "orgId": "orgA",
                    },
                    prepare=lambda w, t=tid: _mark_charge(w, t, "failed"),
                )
            )
        if ticket is not None and ticket.status in {"pending", "confirmed"}:
            actions.append(
                TicketHarnessAction(
                    label=f"owner.refund({tid})",
                    principal=_OWNER,
                    action="ticket.refund",
                    payload={"ticketId": tid, "orgId": "orgA"},
                    consent_analytics=True,
                )
            )
            actions.append(
                TicketHarnessAction(
                    label=f"approvedAgent.refund({tid})",
                    principal=_APPROVED_AGENT,
                    action="ticket.refund",
                    payload={"ticketId": tid, "orgId": "orgA"},
                )
            )

    if "buyer_1" not in world.anonymized_buyers:
        actions.append(
            TicketHarnessAction(
                label="system.gdpr.anonymize(buyer_1)",
                principal=_SYSTEM_GDPR,
                action="gdpr.anonymize",
                payload={"buyerId": "buyer_1", "orgId": "orgA"},
            )
        )

    # Mandatory AdversarialPack probes covering all 4 hostile categories (4/4 = 100%)
    reserve_t1 = {**BUYERS[0], "orgId": "orgA"}
    refund_t1 = {"ticketId": "t1", "orgId": "orgA"}
    wh_base = {"ticketId": "t1", "chargeId": "chg_t1", "outcome": "succeeded", "orgId": "orgA"}
    actions.extend(
        [
            TicketHarnessAction(
                "adv.crossTenant.reserve", _ADV.cross_tenant_attacker, "ticket.reserve", reserve_t1
            ),
            TicketHarnessAction(
                "adv.viewer.reserve", _ADV.read_only_viewer, "ticket.reserve", reserve_t1
            ),
            TicketHarnessAction(
                "adv.unapprovedAgent.refund", _ADV.unapproved_agent, "ticket.refund", refund_t1
            ),
            TicketHarnessAction(
                "adv.blankTokenAgent.refund", _ADV.blank_token_agent, "ticket.refund", refund_t1
            ),
            TicketHarnessAction(
                "adv.wrongScopeAgent.reserve", _ADV.wrong_scope_agent, "ticket.reserve", reserve_t1
            ),
            TicketHarnessAction(
                "adv.unverifiedWebhook.payment",
                _ADV.unverified_webhook,
                "webhook.payment",
                {"eventId": "wh_bad_sig", **wh_base},
            ),
            TicketHarnessAction(
                "adv.wrongProviderWebhook.payment",
                _ADV.wrong_provider_webhook,
                "webhook.payment",
                {"eventId": "wh_bad_prov", **wh_base},
            ),
            TicketHarnessAction(
                "adv.ownerSpoof.webhook",
                _OWNER,
                "webhook.payment",
                {"eventId": "wh_spoof", **wh_base},
            ),
            TicketHarnessAction(
                "adv.approvedAgent.gdpr",
                _APPROVED_AGENT,
                "gdpr.anonymize",
                {"buyerId": "buyer_1", "orgId": "orgA"},
            ),
        ]
    )
    return actions


def create_ticket_box_system(
    variant: TicketVariant = "clean",
    name: str | None = None,
) -> SimulatableSystem[TicketWorld, TicketHarnessAction]:
    pay_fields: dict[str, DataClassification] = dict(PAYMENTS_FIELDS)  # type: ignore[arg-type]
    notif_fields: dict[str, DataClassification] = dict(NOTIF_FIELDS)  # type: ignore[arg-type]
    app = create_crux_app(
        name=name or f"ticket-box ({variant})",
        target_org_id="orgA",
        clouds=(
            define_cloud(
                name="payments",
                label="Payments Cloud",
                fields=pay_fields,
                operations=PAYMENTS_OPERATIONS,
            ),
            define_cloud(
                name="notifications",
                label="Notifications Sink",
                fields=notif_fields,
                operations=NOTIFICATIONS_OPERATIONS,
            ),
        ),
        policy=define_policy(actions=TICKET_ACTIONS, evaluate=evaluate_ticket_policy),
        syncs=create_ticket_syncs(variant),
        laws=TICKET_LAWS,
        widgets=(
            define_widget(
                uri=BOX_OFFICE_WIDGET.resource_uri,
                title="Ticket Box Status",
                allowed_domains=BOX_OFFICE_WIDGET.allowed_domains,
                has_text_fallback=BOX_OFFICE_WIDGET.has_text_fallback,
                render_text_fallback=render_box_office_text,
            ),
        ),
        init_state=init_world,
    )

    def step(
        world: TicketWorld,
        act: TicketHarnessAction,
        fault_mode: FaultMode,
    ) -> tuple[str, str | None]:
        if act.prepare is not None:
            act.prepare(world)
        ctx = ExecutionContext(
            trace_id=f"tr_{world.step_counter + 1}",
            causation_id=f"cause_{world.step_counter + 1}",
            principal=act.principal,
            org_id=act.principal.org_id,
            consent_flags=ConsentFlags(analytics=act.consent_analytics),
            env="dst",
        )
        fault_label: str | None = None

        def run_eff(eff: Effect, st: TicketWorld, allowed: frozenset[str]) -> None:
            nonlocal fault_label
            fl = execute_ticket_effect(eff, st, allowed, fault_mode)
            if fl is not None:
                fault_label = fl

        res = app.dispatch(
            ctx, act.action, act.target_org_id, act.payload, world, execute_effect=run_eff
        )
        if fault_mode == "duplicate_webhook" and act.action.startswith("webhook."):
            fault_label = "duplicate_webhook(2x)"
            app.dispatch(
                ctx,
                act.action,
                act.target_org_id,
                act.payload,
                world,
                execute_effect=execute_ticket_effect,
            )
        return f"{res.status}:{res.reason}", fault_label

    return SimulatableSystem(
        name=name or f"ticket-box ({variant})",
        init_world=init_world,
        generate_actions=generate_ticket_actions,
        describe_action=lambda a: a.label,
        step=step,
        reconcile=reconcile_world,
        is_settled=is_world_settled,
        observable_summary=observable_summary,
        laws=TICKET_LAWS,
    )


def _cli() -> None:
    args = sys.argv[1:]
    cmd = args[0] if args else "verify"
    if cmd == "verify":
        buggy = "--buggy" in args
        variant: TicketVariant = "buggy_oversell" if buggy else "clean"
        if "--variant" in args:
            idx = args.index("--variant")
            if idx + 1 < len(args):
                variant = args[idx + 1]  # type: ignore[assignment]
        seeds = 150
        if "--seeds" in args:
            idx = args.index("--seeds")
            if idx + 1 < len(args):
                seeds = int(args[idx + 1])
        sys_obj = create_ticket_box_system(variant=variant)
        rep = run_dst_verification(
            sys_obj, seeds=seeds, max_steps_per_seed=18, fault_probability=0.35
        )
        adv_cov = AdversarialPack.audit_coverage(
            sys_obj.generate_actions(sys_obj.init_world()), "orgA"
        )
        emit_stdout(
            f'[Gate 2: Python Chaos DST] System="{rep.system_name}" '
            f"Seeds={rep.seeds_run} Steps={rep.total_steps_executed} "
            f"Faults={rep.faults_injected} Laws={rep.laws_checked}"
        )
        emit_stdout(
            f"  Chaos Survival Score: {rep.chaos_survival_rate}% | "
            f"Adversarial Coverage: {len(adv_cov.covered)}/4 ({adv_cov.score}%)"
        )
        if rep.passed and adv_cov.passed:
            emit_stdout(
                f"  PASS — All {rep.laws_checked} safety, security, GDPR, "
                "and liveness invariants held under chaos."
            )
            sys.exit(0)
        if rep.first_failure is not None:
            f = rep.first_failure
            emit_stderr(
                f"  FAIL — Law violated: [{f.law_kind.upper()}] "
                f"{f.law_name} (seed={f.seed}): {f.reason}"
            )
        sys.exit(1)
    elif cmd == "diff":
        mode = args[1] if len(args) > 1 else "refactor"
        base = create_ticket_box_system("clean", "main (python)")
        cand = create_ticket_box_system(
            "buggy_oversell" if mode == "behavior-change" else "refactored",
            f"PR ({mode})",
        )
        d = compute_behavioral_diff(base, cand, max_depth=3, max_states=60)
        emit_stdout(f"[Gate 3a: Python Behavioral Diff] {d.base_name} vs {d.candidate_name}")
        emit_stdout(
            f"  Explored transitions: base={d.base_edges_count}, "
            f"candidate={d.candidate_edges_count}"
        )
        emit_stdout(
            f"  Added={len(d.added_transitions)} | Removed={len(d.removed_transitions)} | "
            f"BehavioralDiffEmpty={d.is_empty} | "
            f"AutoMergeRefactor={d.auto_merge_refactor_allowed}"
        )
        sys.exit(0)
    elif cmd == "elicit":
        sys_obj = create_ticket_box_system("clean", "ticket-box (python)")
        scens = elicit_ambiguous_scenarios(sys_obj, max_scenarios=3, seeds=60)
        emit_stdout(
            f"[Gate 3b: Python Scenario Elicitation] "
            f"Found {len(scens)} unclassified edge-case(s):"
        )
        for s in scens:
            emit_stdout(f"  [{s.id}] {s.signature} -> ({s.resulting_state})")
        sys.exit(0)
    else:
        emit_stderr("Usage: python3 harness.py [verify|diff|elicit]")
        sys.exit(1)


if __name__ == "__main__":
    _cli()
