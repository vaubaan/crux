"""Automated unittest suite for Crux Python engine & ticket-box.

Covers AST linter ARCH-000..011, DST, Behavioral Diff, Scenario Elicitation, and Runtime.
"""

from __future__ import annotations

import shutil
import sys
import tempfile
import unittest
from pathlib import Path

EXAMPLE_ROOT = Path(__file__).resolve().parent.parent
CRUX_PY = EXAMPLE_ROOT.parent.parent / "python"
if str(EXAMPLE_ROOT) not in sys.path:
    sys.path.insert(0, str(EXAMPLE_ROOT))
if str(CRUX_PY) not in sys.path:
    sys.path.insert(0, str(CRUX_PY))

from crux_py.ast_linter import run_python_arch_lint
from crux_py.core_types import ConsentFlags, ExecutionContext, LawDefinition, Principal
from crux_py.dst_engine import (
    SimulatableSystem,
    compute_behavioral_diff,
    elicit_ambiguous_scenarios,
    run_dst_verification,
)
from src.harness import create_ticket_box_system, init_world
from src.platform.telemetry import redact_payload
from src.surface.mcp_handler import handle_mcp_command, render_status_fallback


class CruxPythonTests(unittest.TestCase):
    def test_ast_linter_passes_on_reference_app(self) -> None:
        rep = run_python_arch_lint(EXAMPLE_ROOT)
        self.assertTrue(rep["passed"], rep["diagnostics"])
        self.assertEqual(len(rep["diagnostics"]), 0)
        self.assertGreaterEqual(rep["filesChecked"], 14)

    def test_ast_linter_catches_all_8_rules(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="crux-py-neg-"))
        try:
            def w(rel: str, content: str) -> None:
                p = tmp / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(content, encoding="utf-8")

            w(
                "src/syncs/bad.py",
                "import os, time, random, requests\n"
                "from src.platform import secrets\n"
                "def bad():\n"
                "    k = os.environ.get('SUPABASE_SERVICE_ROLE_KEY')\n"
                "    print(k, time.time(), random.random())\n"
                "    open('/tmp/x')\n"
                "    return requests.get('https://evil.example')\n",
            )
            w("src/clouds/broken/contract.py", "X = 1\n")
            w(
                "src/surface/widgets/bad_widget.py",
                "from src.laws import ticket_laws\nW = {'id': 'bad'}\n",
            )

            rep = run_python_arch_lint(tmp)
            self.assertFalse(rep["passed"])
            rules = {d["rule"] for d in rep["diagnostics"]}
            expected_rules = [
                "ARCH-001", "ARCH-002", "ARCH-003", "ARCH-004",
                "ARCH-005", "ARCH-006", "ARCH-007", "ARCH-008",
            ]
            for r in expected_rules:
                self.assertIn(r, rules, f"Missing rule {r}, got {rules}")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_regression_fix1_fail_closed_and_src_dir_exclude(self) -> None:
        empty = Path(tempfile.mkdtemp(prefix="crux-py-empty-"))
        try:
            rep = run_python_arch_lint(empty)
            self.assertFalse(rep["passed"])
            self.assertEqual(rep["filesChecked"], 0)
            self.assertTrue(any(d["rule"] == "ARCH-000" for d in rep["diagnostics"]))

            def w(rel: str, content: str) -> None:
                p = empty / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(content, encoding="utf-8")

            w("src/legacy/old.py", "import os\nprint(os.environ.get('X'))\n")
            w("src/crux/platform/secrets.py", "import os\nK = os.environ.get('STRIPE_KEY', '')\n")
            w("src/crux/syncs/bad.py", "import time\ndef f(): return time.time()\n")

            bad_rep = run_python_arch_lint(empty, src_dir="src/crux")
            self.assertFalse(bad_rep["passed"])
            rules = {d["rule"] for d in bad_rep["diagnostics"]}
            self.assertIn("ARCH-003", rules)
            self.assertNotIn("ARCH-001", rules)

            clean_rep = run_python_arch_lint(empty, src_dir="src/crux", excludes=["bad.py"])
            self.assertTrue(clean_rep["passed"], clean_rep["diagnostics"])
            self.assertEqual(clean_rep["filesChecked"], 1)
        finally:
            shutil.rmtree(empty, ignore_errors=True)

    def test_regression_fix2_and_fix4_surface_print_and_service_role_isolation(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="crux-py-sec-"))
        try:
            def w(rel: str, content: str) -> None:
                p = tmp / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(content, encoding="utf-8")

            w("src/platform/telemetry.py", "def emit(msg: str) -> None:\n    print(msg)\n")
            w(
                "src/surface/http/handler.py",
                "def handle(email: str) -> None:\n    print('leak:', email)\n",
            )
            w("src/surface/http/reconciler_status.py", "KEY = 'SUPABASE_SERVICE_ROLE_KEY'\n")
            w(
                "src/workers/reconciler.py",
                "def run(service_role_key: str) -> int:\n    return len(service_role_key)\n",
            )
            w(
                "src/laws/secrets.py",
                "FORBIDDEN_KEYS = ('service_role_key', 'SUPABASE_SERVICE_ROLE_KEY')\n",
            )

            rep = run_python_arch_lint(tmp)
            self.assertFalse(rep["passed"])
            arch002_files = [d["file"] for d in rep["diagnostics"] if d["rule"] == "ARCH-002"]
            self.assertEqual(arch002_files, ["src/surface/http/handler.py"])

            arch006_files = [d["file"] for d in rep["diagnostics"] if d["rule"] == "ARCH-006"]
            self.assertEqual(arch006_files, ["src/surface/http/reconciler_status.py"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_regression_fix5_domain_agnostic_elicitation(self) -> None:
        def step(world: dict[str, object], action: str, _fault: str) -> tuple[str, str | None]:
            if action == "usb_disconnect":
                world["connected"] = False
                world["out"] = "builtin"
                return "fallback:builtin", None
            if not world["connected"]:
                return "denied:no_usb", None
            world["out"] = "usb"
            return "applied:usb", None

        audio_sys: SimulatableSystem[dict[str, object], str] = SimulatableSystem(
            name="py-audio-mini",
            init_world=lambda: {"connected": True, "out": "builtin"},
            generate_actions=lambda _w: ["route_usb", "usb_disconnect"],
            describe_action=lambda a: a,
            step=step,
            reconcile=lambda _w, _t=6: 0,
            is_settled=lambda _w: True,
            fingerprint=lambda w: f"{w['connected']}:{w['out']}",
            observable_summary=lambda w: f"connected={w['connected']},out={w['out']}",
            laws=(
                LawDefinition(
                    name="no_dangling_usb",
                    kind="safety",
                    description="No USB output while disconnected",
                    check=lambda w: True if (w["connected"] or w["out"] != "usb") else "dangling usb",
                ),
            ),
        )
        scens = elicit_ambiguous_scenarios(audio_sys, max_scenarios=3, seeds=40)
        self.assertGreaterEqual(len(scens), 1)
        self.assertTrue(any("usb_disconnect" in s.signature or "route_usb" in s.signature for s in scens))

    def test_dst_clean_100_percent_and_buggy_variants_caught(self) -> None:
        clean_rep = run_dst_verification(create_ticket_box_system("clean"), seeds=150)
        self.assertTrue(clean_rep.passed, clean_rep.first_failure)
        self.assertEqual(clean_rep.chaos_survival_rate, 100.0)
        self.assertGreater(clean_rep.faults_injected, 30)

        oversell_rep = run_dst_verification(create_ticket_box_system("buggy_oversell"), seeds=150)
        self.assertFalse(oversell_rep.passed)
        assert oversell_rep.first_failure is not None
        self.assertEqual(oversell_rep.first_failure.law_name, "law_no_overselling")

        leak_rep = run_dst_verification(create_ticket_box_system("buggy_leak"), seeds=150)
        self.assertFalse(leak_rep.passed)
        assert leak_rep.first_failure is not None
        self.assertEqual(leak_rep.first_failure.law_name, "law_zero_pii_or_secret_leak")

    def test_behavioral_diff_and_elicitation(self) -> None:
        clean = create_ticket_box_system("clean")
        ref = create_ticket_box_system("refactored")
        buggy = create_ticket_box_system("buggy_oversell")

        d_ref = compute_behavioral_diff(clean, ref)
        self.assertTrue(d_ref.is_empty)
        self.assertTrue(d_ref.auto_merge_refactor_allowed)
        self.assertGreater(d_ref.base_edges_count, 10)

        d_bug = compute_behavioral_diff(clean, buggy)
        self.assertFalse(d_bug.is_empty)
        self.assertFalse(d_bug.auto_merge_refactor_allowed)

        scens = elicit_ambiguous_scenarios(clean, max_scenarios=3)
        self.assertGreaterEqual(len(scens), 1)

    def test_pii_redaction_and_mcp_surface_dispatch(self) -> None:
        red = redact_payload(
            {"ticketId": "t1", "buyerEmail": "alice@ex.com", "webhookSecret": "whsec_123", "extra": "x"},
            {"ticketId": "public", "buyerEmail": "pii", "webhookSecret": "secret"},
        )
        self.assertEqual(red["ticketId"], "t1")
        self.assertEqual(red["webhookSecret"], "[REDACTED_SECRET]")
        self.assertTrue(str(red["buyerEmail"]).startswith("[REDACTED_PII"))
        self.assertTrue(str(red["extra"]).startswith("[REDACTED_PII"))

        world = init_world()
        owner_ctx = ExecutionContext(
            trace_id="t_mcp",
            causation_id="c_mcp",
            principal=Principal(actor="user", user_id="u1", org_id="orgA", role="owner"),
            org_id="orgA",
            consent_flags=ConsentFlags(analytics=True),
        )
        res = handle_mcp_command(
            owner_ctx,
            "ticket.reserve",
            "orgA",
            {"ticketId": "t1", "buyerId": "buyer_1", "buyerEmail": "alice@example.com", "orgId": "orgA"},
            world,
        )
        self.assertEqual(res.status, "applied")
        self.assertIn("1/2 seats held", render_status_fallback(world))

    def test_v21_canonical_fingerprint_catches_hidden_field_and_normalizes(self) -> None:
        from dataclasses import dataclass, field
        from decimal import Decimal
        from enum import Enum
        import math
        from crux_py import canonical_fingerprint

        class Mode(Enum):
            LIVE = "live"
            SAFE = "safe"

        @dataclass
        class MixerState:
            active: bool
            fader_db: float
            gain: Decimal
            mode: Mode
            tags: set[str] = field(default_factory=set)
            channels: dict[str, int] = field(default_factory=dict)

        s1 = MixerState(True, -0.0, Decimal("-0.00"), Mode.LIVE, {"b", "a"}, {"ch2": 2, "ch1": 1})
        s2 = MixerState(True, 0.0, Decimal("0"), Mode.LIVE, {"a", "b"}, {"ch1": 1, "ch2": 2})
        self.assertEqual(canonical_fingerprint(s1), canonical_fingerprint(s2))
        self.assertEqual(canonical_fingerprint(-0.0), canonical_fingerprint(0.0))
        self.assertIn("NaN", canonical_fingerprint(math.nan))
        self.assertIn("Infinity", canonical_fingerprint(math.inf))
        self.assertIn("-Infinity", canonical_fingerprint(-math.inf))

        s3 = MixerState(True, -6.5, Decimal("0"), Mode.LIVE, {"a", "b"}, {"ch1": 1, "ch2": 2})
        self.assertNotEqual(canonical_fingerprint(s2), canonical_fingerprint(s3))

        cyc: dict[str, object] = {"name": "root"}
        cyc["self"] = cyc
        self.assertIn("[Circular]", canonical_fingerprint(cyc))

        sys_auto: SimulatableSystem[dict[str, float], str] = SimulatableSystem(
            name="auto-fp-base",
            init_world=lambda: {"fader_db": 0.0, "muted": 0.0},
            generate_actions=lambda _w: ["nudge"],
            describe_action=lambda a: a,
            step=lambda w, _a, _f: (w.__setitem__("fader_db", -3.0) or "ok", None),
            reconcile=lambda _w, _t=6: 0,
            is_settled=lambda _w: True,
            observable_summary=lambda w: f"muted={w['muted']}",
            laws=(),
        )
        sys_mutated: SimulatableSystem[dict[str, float], str] = SimulatableSystem(
            name="auto-fp-mutated",
            init_world=lambda: {"fader_db": 0.0, "muted": 0.0},
            generate_actions=lambda _w: ["nudge"],
            describe_action=lambda a: a,
            step=lambda w, _a, _f: (w.__setitem__("fader_db", -6.0) or "ok", None),
            reconcile=lambda _w, _t=6: 0,
            is_settled=lambda _w: True,
            observable_summary=lambda w: f"muted={w['muted']}",
            laws=(),
        )
        diff = compute_behavioral_diff(sys_auto, sys_mutated, max_depth=2, max_states=10)
        self.assertFalse(diff.is_empty)

    def test_v21_adversarial_pack_and_coverage_audit(self) -> None:
        from crux_py import (
            ADVERSARIAL_FAULTS,
            ADVERSARIAL_NUMBERS,
            ADVERSARIAL_STRINGS,
            AdversarialPack,
            adversarial_principals,
            audit_adversarial_coverage,
        )

        self.assertEqual(len(ADVERSARIAL_NUMBERS), 7)
        self.assertIn("../etc/passwd", ADVERSARIAL_STRINGS)
        self.assertIn("__proto__", ADVERSARIAL_STRINGS)
        self.assertEqual(
            ADVERSARIAL_FAULTS,
            ("duplicate_webhook", "ambiguous_timeout_succeeded", "ambiguous_timeout_failed"),
        )

        owner = Principal(actor="user", user_id="u1", org_id="orgA", role="owner")
        fail_rep = audit_adversarial_coverage([{"label": "user.reserve", "principal": owner}], "orgA")
        self.assertFalse(fail_rep.passed)
        self.assertEqual(fail_rep.score, 0.0)
        self.assertEqual(len(fail_rep.missing), 4)

        adv = adversarial_principals("orgA")
        self.assertIn("tickets:write", adv.unapproved_agent.scopes)
        full_actions = [{"label": "happy", "principal": owner}] + [
            {"label": f"adv_{i}", "principal": p} for i, p in enumerate(adv.all())
        ]
        pass_rep = AdversarialPack.audit_coverage(full_actions, "orgA")
        self.assertTrue(pass_rep.passed)
        self.assertEqual(pass_rep.score, 100.0)

        # Verify bundled ticket-box harness achieves 4/4 adversarial coverage
        tb_sys = create_ticket_box_system("clean")
        tb_cov = AdversarialPack.audit_coverage(tb_sys.generate_actions(tb_sys.init_world()), "orgA")
        self.assertTrue(tb_cov.passed, tb_cov.missing)
        self.assertEqual(tb_cov.score, 100.0)

    def test_arch009_human_surface_readability_gate(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="crux-arch009-py-"))
        try:
            def w(rel: str, content: str) -> None:
                p = tmp / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(content, encoding="utf-8")

            body = "\n".join(f"    v{i} = {i}" for i in range(21))
            w("src/laws/too_long.py", f"def check_too_long() -> bool:\n{body}\n    return v0 == 0\n")
            w(
                "src/laws/too_deep.py",
                "def check_too_deep(items):\n"
                "    for item in items:\n"
                "        if item.active:\n"
                "            if not item.ok:\n"
                "                return 'deep violation'\n"
                "    return True\n",
            )
            w(
                "src/laws/magic_regex.py",
                "import re\n"
                "def check_regex(text: str) -> bool | str:\n"
                "    if re.search(r'sk_live_[0-9]+', text):\n"
                "        return 'leak'\n"
                "    return True\n",
            )
            w(
                "src/domain/helper.py",
                "import re\n"
                f"def parse_domain(items, text):\n{body}\n"
                "    for item in items:\n"
                "        if item:\n"
                "            if re.search(r'ok', text):\n"
                "                return v0\n"
                "    return 0\n",
            )

            rep = run_python_arch_lint(tmp)
            self.assertFalse(rep["passed"])
            arch009 = [d for d in rep["diagnostics"] if d["rule"] == "ARCH-009"]
            self.assertTrue(
                any(d["file"] == "src/laws/too_long.py" and "max 20" in d["message"] for d in arch009)
            )
            self.assertTrue(
                any(d["file"] == "src/laws/too_deep.py" and "depth 3" in d["message"] for d in arch009)
            )
            magic_diags = [d for d in arch009 if d["file"] == "src/laws/magic_regex.py"]
            self.assertGreaterEqual(len(magic_diags), 2)
            self.assertFalse(any(d["file"] == "src/domain/helper.py" for d in arch009))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

        clean_tmp = Path(tempfile.mkdtemp(prefix="crux-arch009-py-ok-"))
        try:
            p = clean_tmp / "src/laws/clean.py"
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(
                'def _is_forbidden(status: str) -> bool:\n'
                '    return status in {"orphaned", "leaked"}\n\n'
                'def check_clean(statuses: list[str]) -> bool | str:\n'
                '    for status in statuses:\n'
                '        if status == "active":\n'
                '            continue\n'
                '        elif status == "paused":\n'
                '            continue\n'
                '        elif _is_forbidden(status):\n'
                '            return f"Forbidden: {status}"\n'
                '    return True\n',
                encoding="utf-8",
            )
            clean_rep = run_python_arch_lint(clean_tmp)
            self.assertTrue(clean_rep["passed"], clean_rep["diagnostics"])
        finally:
            shutil.rmtree(clean_tmp, ignore_errors=True)

    def test_v30_create_crux_app_4_stage_dispatch_and_policy_matrix(self) -> None:
        from crux_py import (
            PolicyDecision,
            SinkEffect,
            SyncStepResult,
            adversarial_principals,
            create_crux_app,
            define_cloud,
            define_law,
            define_policy,
            define_sync,
            define_widget,
        )
        from src.app import app as ticket_box_app

        sync_calls = 0

        def run_refund(
            state: dict[str, int],
            payload: dict[str, object],
            _ctx: ExecutionContext,
        ) -> SyncStepResult[dict[str, int]]:
            nonlocal sync_calls
            sync_calls += 1
            sink = SinkEffect(
                cloud="notifications",
                event="ticket_refunded",
                payload={
                    "ticketId": payload.get("ticketId", "t1"),
                    "buyerEmail": "alice@example.com",
                    "webhookSecret": "whsec_secret_999",
                    "undeclared_token": "raw_leak",
                },
                requires_consent=True,
            )
            return SyncStepResult(
                status="applied",
                reason="refunded",
                next_state={"refunded": state["refunded"] + 1},
                effects=(sink,),
            )

        unit_app = create_crux_app(
            name="py-runtime-unit",
            target_org_id="orgA",
            clouds=(
                define_cloud(
                    name="notifications",
                    label="Notifications",
                    fields={"ticketId": "public", "buyerEmail": "pii", "webhookSecret": "secret"},
                    operations=("trackEvent",),
                ),
            ),
            policy=define_policy(
                actions=("ticket.refund",),
                evaluate=lambda p, _act, org: (
                    PolicyDecision("permit", "owner_ok")
                    if p.actor == "user" and p.org_id == org and p.role == "owner"
                    else PolicyDecision("forbid", "denied_by_policy")
                ),
            ),
            syncs=(define_sync(action="ticket.refund", run=run_refund),),
            laws=(
                define_law(
                    id="non_negative",
                    kind="safety",
                    statement="refunded >= 0",
                    holds=lambda s: True if s["refunded"] >= 0 else "neg",
                ),
            ),
            widgets=(
                define_widget(
                    uri="ui://test",
                    title="Test",
                    allowed_domains=(),
                    has_text_fallback=True,
                    render_text_fallback=lambda s: str(s),
                ),
            ),
            init_state=lambda: {"refunded": 0},
        )

        sample_payload = {
            "ticketId": "t1",
            "buyerEmail": "alice@example.com",
            "webhookSecret": "whsec_secret_999",
        }
        adv = adversarial_principals("orgA")
        bad_ctx = ExecutionContext(
            trace_id="t1",
            causation_id="c1",
            principal=adv.unapproved_agent,
            org_id="orgA",
            consent_flags=ConsentFlags(),
        )
        denied = unit_app.dispatch(bad_ctx, "ticket.refund", "orgA", sample_payload, {"refunded": 0})
        self.assertEqual(denied.status, "denied")
        self.assertEqual(sync_calls, 0)
        denied_payload = denied.redacted_telemetry[0]["payload"]
        self.assertEqual(denied_payload["webhookSecret"], "[REDACTED_SECRET]")
        self.assertTrue(str(denied_payload["buyerEmail"]).startswith("[REDACTED_PII:"))

        owner = Principal(actor="user", user_id="u1", org_id="orgA", role="owner")
        ok_ctx = ExecutionContext(
            trace_id="t2",
            causation_id="c2",
            principal=owner,
            org_id="orgA",
            consent_flags=ConsentFlags(analytics=True),
        )
        applied = unit_app.dispatch(ok_ctx, "ticket.refund", "orgA", sample_payload, {"refunded": 0})
        self.assertEqual(applied.status, "applied")
        self.assertEqual(sync_calls, 1)
        sink_rec = [r for r in applied.redacted_telemetry if r["source"] == "sink"][0]
        self.assertEqual(sink_rec["payload"]["ticketId"], "t1")
        self.assertEqual(sink_rec["payload"]["webhookSecret"], "[REDACTED_SECRET]")
        self.assertEqual(sink_rec["payload"]["buyerEmail"], "[REDACTED_PII:17ch]")
        self.assertEqual(sink_rec["payload"]["undeclared_token"], "[REDACTED_PII:8ch]")

        # Policy matrix & board snapshot on bundled ticket-box app
        matrix = ticket_box_app.evaluate_policy_matrix("orgA")
        self.assertEqual(len(matrix["rows"]), 4)
        self.assertEqual(len(matrix["actors"]), 11)

        def row_map(action: str) -> dict[str, str]:
            row = next(r for r in matrix["rows"] if r["action"] == action)
            return {c["actorId"]: c["effect"] for c in row["cells"]}

        refund_cells = row_map("ticket.refund")
        self.assertEqual(refund_cells["owner"], "permit")
        self.assertEqual(refund_cells["approvedAgent"], "permit")
        self.assertEqual(refund_cells["unapprovedAgent"], "forbid")
        self.assertEqual(refund_cells["blankTokenAgent"], "forbid")
        self.assertEqual(refund_cells["wrongScopeAgent"], "forbid")
        self.assertEqual(refund_cells["crossTenantAttacker"], "forbid")
        self.assertEqual(refund_cells["readOnlyViewer"], "forbid")

        webhook_cells = row_map("webhook.payment")
        self.assertEqual(webhook_cells["verifiedWebhook"], "permit")
        self.assertEqual(webhook_cells["owner"], "forbid")
        self.assertEqual(webhook_cells["unverifiedWebhook"], "forbid")
        self.assertEqual(webhook_cells["wrongProviderWebhook"], "forbid")

        gdpr_cells = row_map("gdpr.anonymize")
        self.assertEqual(gdpr_cells["owner"], "permit")
        self.assertEqual(gdpr_cells["system"], "permit")
        self.assertEqual(gdpr_cells["approvedAgent"], "forbid")
        self.assertEqual(gdpr_cells["crossTenantAttacker"], "forbid")

        snap = ticket_box_app.export_board_snapshot(seeds=15)
        self.assertEqual(snap["appName"], "ticket-box")
        self.assertEqual(len(snap["clouds"]), 2)
        self.assertEqual(len(snap["laws"]), 4)

    def test_v30_arch010_container_boundary_gate(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="crux-arch010-py-"))
        try:
            def w(rel: str, content: str) -> None:
                p = tmp / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(content, encoding="utf-8")

            w(
                "src/surface/http/bad_sync.py",
                "from src.syncs.ticket_syncs import create_ticket_syncs\n"
                "X = create_ticket_syncs\n",
            )
            w(
                "src/surface/http/bad_adapter.py",
                "from src.clouds.payments.adapter import create_charge_adapter\n"
                "Y = create_charge_adapter\n",
            )
            w(
                "src/surface/http/good.py",
                "from src.app import app\n"
                "from src.clouds.payments.contract import PaymentCharge\n"
                "OK = (app, PaymentCharge)\n",
            )

            rep = run_python_arch_lint(tmp)
            self.assertFalse(rep["passed"])
            arch010 = [d for d in rep["diagnostics"] if d["rule"] == "ARCH-010"]
            self.assertEqual(
                sorted(d["file"] for d in arch010),
                ["src/surface/http/bad_adapter.py", "src/surface/http/bad_sync.py"],
            )
            for d in arch010:
                self.assertIn("app.dispatch(...) in src/app.py", d["message"])
            self.assertFalse(any(d["file"] == "src/surface/http/good.py" for d in rep["diagnostics"]))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_v30_arch011_thin_composition_root_gate(self) -> None:
        def run_case(content: str) -> dict:
            tmp = Path(tempfile.mkdtemp(prefix="crux-arch011-py-"))
            try:
                p = tmp / "src/app.py"
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(content, encoding="utf-8")
                return run_python_arch_lint(tmp)
            finally:
                shutil.rmtree(tmp, ignore_errors=True)

        long_rep = run_case("\n".join(f"C_{i} = {i}" for i in range(121)) + "\n")
        self.assertFalse(long_rep["passed"])
        long_diags = [
            d
            for d in long_rep["diagnostics"]
            if d["rule"] == "ARCH-011" and "max 120" in d["message"]
        ]
        self.assertEqual(len(long_diags), 1)
        self.assertEqual((long_diags[0]["line"], long_diags[0]["col"]), (1, 1))

        loop_rep = run_case(
            "def bad(xs):\n"
            "    total = 0\n"
            "    for x in xs:\n"
            "        total += x\n"
            "    while total > 10:\n"
            "        total -= 1\n"
            "    return total\n"
            "async def bad_async(xs):\n"
            "    async for x in xs:\n"
            "        pass\n"
        )
        self.assertFalse(loop_rep["passed"])
        self.assertEqual(len([d for d in loop_rep["diagnostics"] if d["rule"] == "ARCH-011"]), 3)

        regex_rep = run_case("import re\nPAT = re.compile(r'^org_[a-z]+$')\n")
        self.assertFalse(regex_rep["passed"])
        self.assertEqual(len([d for d in regex_rep["diagnostics"] if d["rule"] == "ARCH-011"]), 2)

        io_rep = run_case(
            "import requests\n"
            "def bad_io():\n"
            "    f = open('/tmp/x')\n"
            "    return requests.get('https://api.example.com', data=f)\n"
        )
        self.assertFalse(io_rep["passed"])
        io_diags = [d for d in io_rep["diagnostics"] if d["rule"] == "ARCH-011"]
        self.assertEqual(len(io_diags), 2)

        doc = '"""Module docstring\n' + "\n".join(f"doc line {i}" for i in range(40)) + '\n"""\n'
        comments = "\n".join(f"# wiring note {i}" for i in range(50)) + "\n"
        code = "\n".join(f"WIRE_{i} = {i}" for i in range(50)) + "\n"
        gen = "ITEMS = tuple(x * 2 for x in (1, 2, 3))\n"
        clean_rep = run_case(doc + comments + code + gen)
        self.assertTrue(clean_rep["passed"], clean_rep["diagnostics"])

    def test_anti_bypass_arch012_and_surface_io_arch004(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="crux-antibypass-py-"))
        try:
            def w(rel: str, content: str) -> None:
                p = tmp / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(content, encoding="utf-8")

            w("src/yolo/bypass.py", "import requests\ndef pay(): return requests.get('https://x')\n")
            w(
                "src/surface/http_pay.py",
                "import stripe\ndef pay():\n    open('/tmp/a')\n    return stripe\n",
            )
            w("src/clouds/payments/fake.py", "import httpx\ndef charge(): return httpx\n")
            w(
                "src/clouds/payments/adapter.py",
                "import requests\ndef charge():\n    open('/tmp/a')\n    return requests\n",
            )
            w("src/__init__.py", "OK = True\n")

            rep = run_python_arch_lint(tmp)
            self.assertFalse(rep["passed"])
            arch012 = [d["file"] for d in rep["diagnostics"] if d["rule"] == "ARCH-012"]
            self.assertEqual(arch012, ["src/yolo/bypass.py"])

            arch004 = {d["file"] for d in rep["diagnostics"] if d["rule"] == "ARCH-004"}
            self.assertIn("src/yolo/bypass.py", arch004)
            self.assertIn("src/surface/http_pay.py", arch004)
            self.assertIn("src/clouds/payments/fake.py", arch004)
            self.assertNotIn("src/clouds/payments/adapter.py", arch004)
            self.assertNotIn("src/__init__.py", arch004)

            clean = run_python_arch_lint(tmp, excludes=["yolo/", "http_pay.py", "fake.py"])
            self.assertTrue(clean["passed"], clean["diagnostics"])
            self.assertEqual(clean["filesChecked"], 2)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
