"""Gates 2 & 3 — Python Deterministic Simulation Testing (DST), Behavioral Diff & Scenario Elicitation."""

from __future__ import annotations

from collections import deque
import dataclasses
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
import json
import math
from typing import Any, Callable, Generic, Literal, TypeVar

from .core_types import LawDefinition

W = TypeVar("W")
A = TypeVar("A")

FaultMode = Literal[
    "normal",
    "duplicate_webhook",
    "ambiguous_timeout_succeeded",
    "ambiguous_timeout_failed",
]


def _serialize_canonical(value: Any, ancestors: set[int]) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if math.isnan(value):
            return '"NaN"'
        if math.isinf(value):
            return '"Infinity"' if value > 0 else '"-Infinity"'
        if value == 0.0:
            return "0.0"
        return repr(value)
    if isinstance(value, Decimal):
        if value.is_nan():
            return '"NaN"'
        if value.is_infinite():
            return '"Infinity"' if value > 0 else '"-Infinity"'
        if value == 0:
            return '"Decimal(0)"'
        norm = value.normalize()
        exp = norm.as_tuple().exponent
        rendered = format(norm, "f") if isinstance(exp, int) and abs(exp) <= 50 else str(norm)
        return json.dumps(f"Decimal({rendered})")
    if isinstance(value, Enum):
        enum_val = _serialize_canonical(value.value, ancestors)
        return f'{{"$enum":{json.dumps(f"{type(value).__name__}.{value.name}")},"value":{enum_val}}}'
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, (bytes, bytearray)):
        return f'{{"$bytes":{json.dumps(bytes(value).hex())}}}'
    if isinstance(value, (datetime, date)):
        return json.dumps(value.isoformat())

    obj_id = id(value)
    if obj_id in ancestors:
        return '"[Circular]"'

    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        ancestors.add(obj_id)
        try:
            fields_sorted = sorted(dataclasses.fields(value), key=lambda f: f.name)
            parts = [
                f"{json.dumps(f.name)}:{_serialize_canonical(getattr(value, f.name), ancestors)}"
                for f in fields_sorted
            ]
            return f'{{"$dataclass":{json.dumps(type(value).__name__)},"fields":{{{",".join(parts)}}}}}'
        finally:
            ancestors.discard(obj_id)

    if isinstance(value, dict):
        ancestors.add(obj_id)
        try:
            items = [
                (_serialize_canonical(k, ancestors), _serialize_canonical(v, ancestors))
                for k, v in value.items()
            ]
            items.sort(key=lambda pair: (pair[0], pair[1]))
            # Use JSON object syntax directly when all keys are strings, else canonical entry pairs
            if all(isinstance(k, str) for k in value.keys()):
                return "{" + ",".join(f"{k}:{v}" for k, v in items) + "}"
            return '{"$type":"dict","entries":[' + ",".join(f"[{k},{v}]" for k, v in items) + "]}"
        finally:
            ancestors.discard(obj_id)

    if isinstance(value, (set, frozenset)):
        ancestors.add(obj_id)
        try:
            rendered_items = sorted(_serialize_canonical(item, ancestors) for item in value)
            type_tag = "frozenset" if isinstance(value, frozenset) else "set"
            return f'{{"$type":"{type_tag}","values":[{",".join(rendered_items)}]}}'
        finally:
            ancestors.discard(obj_id)

    if isinstance(value, list):
        ancestors.add(obj_id)
        try:
            return "[" + ",".join(_serialize_canonical(item, ancestors) for item in value) + "]"
        finally:
            ancestors.discard(obj_id)

    if isinstance(value, tuple):
        ancestors.add(obj_id)
        try:
            items = ",".join(_serialize_canonical(item, ancestors) for item in value)
            return f'{{"$type":"tuple","items":[{items}]}}'
        finally:
            ancestors.discard(obj_id)

    if hasattr(value, "__dict__"):
        ancestors.add(obj_id)
        try:
            attrs = sorted(vars(value).items(), key=lambda kv: kv[0])
            parts = [f"{json.dumps(k)}:{_serialize_canonical(v, ancestors)}" for k, v in attrs]
            return f'{{"$object":{json.dumps(type(value).__name__)},"attrs":{{{",".join(parts)}}}}}'
        finally:
            ancestors.discard(obj_id)

    return json.dumps(repr(value), ensure_ascii=False)


def canonical_fingerprint(value: Any) -> str:
    """Auto-derived canonical state fingerprint (zero forgotten fields!).

    Deterministically serializes dataclasses, dicts (sorted keys), sets/frozensets (sorted),
    lists/tuples, Decimal, Enum, floats (-0.0 -> 0.0, NaN/Inf explicit), None, primitives,
    and detects circular references safely ("[Circular]").
    """
    return _serialize_canonical(value, set())


def create_seeded_rng(seed: int) -> Callable[[], float]:
    """Deterministic Mulberry32 PRNG — exact match with TypeScript and Rust."""
    a = seed & 0xFFFFFFFF

    def nxt() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((a ^ (a >> 15)) * (1 | a)) & 0xFFFFFFFF
        t = (t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) ^ t
        t = (t ^ (t >> 14)) & 0xFFFFFFFF
        return t / 4294967296.0

    return nxt


@dataclass
class SimStepLog:
    step: int
    action: str
    outcome: str
    fault: str | None = None


@dataclass
class SimulatableSystem(Generic[W, A]):
    name: str
    init_world: Callable[[], W]
    generate_actions: Callable[[W], list[A]]
    describe_action: Callable[[A], str]
    step: Callable[[W, A, FaultMode], tuple[str, str | None]]
    reconcile: Callable[[W, int], int]
    is_settled: Callable[[W], bool]
    observable_summary: Callable[[W], str]
    laws: tuple[LawDefinition[W], ...]
    fingerprint: Callable[[W], str] = canonical_fingerprint
    known_scenario_signatures: tuple[str, ...] = ()


@dataclass
class DstFailure:
    seed: int
    law_name: str
    law_kind: str
    reason: str
    trace: list[SimStepLog]
    final_state_summary: str


@dataclass
class DstReport:
    system_name: str
    seeds_run: int
    total_steps_executed: int
    faults_injected: int
    laws_checked: int
    passed: bool
    chaos_survival_rate: float
    first_failure: DstFailure | None = None


def run_dst_verification(
    system: SimulatableSystem[W, A],
    seeds: int = 120,
    max_steps_per_seed: int = 18,
    fault_probability: float = 0.35,
) -> DstReport:
    total_steps = 0
    faults_injected = 0
    survived = 0
    first_failure: DstFailure | None = None

    security_laws = [l for l in system.laws if l.kind in {"security", "gdpr"}]
    settled_safety_laws = [l for l in system.laws if l.kind in {"safety", "gdpr"}]
    liveness_laws = [l for l in system.laws if l.kind == "liveness"]

    for seed in range(1, seeds + 1):
        rng = create_seeded_rng((seed * 2654435761) & 0xFFFFFFFF)
        world = system.init_world()
        trace: list[SimStepLog] = []
        failed: DstFailure | None = None

        for step_idx in range(1, max_steps_per_seed + 1):
            candidates = system.generate_actions(world)
            if not candidates:
                break
            action = candidates[int(rng() * len(candidates))]
            fault_mode: FaultMode = "normal"
            if rng() < fault_probability:
                r = rng()
                if r < 0.34:
                    fault_mode = "duplicate_webhook"
                elif r < 0.67:
                    fault_mode = "ambiguous_timeout_succeeded"
                else:
                    fault_mode = "ambiguous_timeout_failed"

            outcome, fault_label = system.step(world, action, fault_mode)
            total_steps += 1
            if fault_label:
                faults_injected += 1
            trace.append(
                SimStepLog(
                    step=step_idx,
                    action=system.describe_action(action),
                    outcome=outcome,
                    fault=fault_label,
                )
            )

            for law in security_laws:
                if law.kind == "gdpr" and not system.is_settled(world):
                    continue
                verdict = law.check(world)
                if verdict is not True:
                    failed = DstFailure(
                        seed=seed,
                        law_name=law.name,
                        law_kind=law.kind,
                        reason=str(verdict),
                        trace=list(trace),
                        final_state_summary=system.observable_summary(world),
                    )
                    break
            if failed:
                break

            if step_idx % 5 == 0 or step_idx == max_steps_per_seed:
                ticks = system.reconcile(world, 12)
                if ticks > 0:
                    trace.append(
                        SimStepLog(
                            step=step_idx,
                            action="system.reconcile()",
                            outcome=f"ran {ticks} tick(s), settled={system.is_settled(world)}",
                        )
                    )
                for law in liveness_laws:
                    verdict = law.check(world)
                    if verdict is not True:
                        failed = DstFailure(
                            seed=seed,
                            law_name=law.name,
                            law_kind=law.kind,
                            reason=str(verdict),
                            trace=list(trace),
                            final_state_summary=system.observable_summary(world),
                        )
                        break
                if failed:
                    break
                if system.is_settled(world):
                    for law in settled_safety_laws:
                        verdict = law.check(world)
                        if verdict is not True:
                            failed = DstFailure(
                                seed=seed,
                                law_name=law.name,
                                law_kind=law.kind,
                                reason=str(verdict),
                                trace=list(trace),
                                final_state_summary=system.observable_summary(world),
                            )
                            break
                if failed:
                    break

        if not failed:
            survived += 1
        elif first_failure is None:
            first_failure = failed

    return DstReport(
        system_name=system.name,
        seeds_run=seeds,
        total_steps_executed=total_steps,
        faults_injected=faults_injected,
        laws_checked=len(system.laws),
        passed=survived == seeds,
        chaos_survival_rate=round((survived / seeds) * 100.0, 2),
        first_failure=first_failure,
    )


@dataclass(frozen=True)
class TransitionEdge:
    from_fp: str
    action: str
    outcome: str
    to_fp: str


@dataclass
class BehavioralDiffReport:
    base_name: str
    candidate_name: str
    base_edges_count: int
    candidate_edges_count: int
    added_transitions: list[TransitionEdge] = field(default_factory=list)
    removed_transitions: list[TransitionEdge] = field(default_factory=list)
    is_empty: bool = True
    auto_merge_refactor_allowed: bool = True


def _resolve_fingerprint(system: SimulatableSystem[W, A], world: W) -> str:
    return system.fingerprint(world) if system.fingerprint is not None else canonical_fingerprint(world)


def _explore_graph(
    system: SimulatableSystem[W, A],
    max_depth: int,
    max_states: int,
) -> dict[str, TransitionEdge]:
    edges: dict[str, TransitionEdge] = {}
    start = system.init_world()
    visited = {_resolve_fingerprint(system, start)}
    queue: deque[tuple[list[A], int]] = deque([([], 0)])

    def replay(actions: list[A]) -> W:
        w = system.init_world()
        for act in actions:
            system.step(w, act, "normal")
            system.reconcile(w, 6)
        return w

    while queue and len(visited) < max_states:
        actions_so_far, depth = queue.popleft()
        if depth >= max_depth:
            continue
        base_w = replay(actions_so_far)
        from_fp = _resolve_fingerprint(system, base_w)
        for act in system.generate_actions(base_w):
            nxt_w = replay(actions_so_far)
            label = system.describe_action(act)
            outcome, _ = system.step(nxt_w, act, "normal")
            system.reconcile(nxt_w, 6)
            to_fp = _resolve_fingerprint(system, nxt_w)
            key = f"{from_fp} --[{label} => {outcome}]--> {to_fp}"
            if key not in edges:
                edges[key] = TransitionEdge(from_fp=from_fp, action=label, outcome=outcome, to_fp=to_fp)
            if to_fp not in visited and len(visited) < max_states:
                visited.add(to_fp)
                queue.append((actions_so_far + [act], depth + 1))
    return edges


def compute_behavioral_diff(
    base_system: SimulatableSystem[W, A],
    candidate_system: SimulatableSystem[W, A],
    max_depth: int = 3,
    max_states: int = 60,
) -> BehavioralDiffReport:
    base_edges = _explore_graph(base_system, max_depth, max_states)
    cand_edges = _explore_graph(candidate_system, max_depth, max_states)
    added = [e for k, e in cand_edges.items() if k not in base_edges]
    removed = [e for k, e in base_edges.items() if k not in cand_edges]
    is_empty = len(added) == 0 and len(removed) == 0
    return BehavioralDiffReport(
        base_name=base_system.name,
        candidate_name=candidate_system.name,
        base_edges_count=len(base_edges),
        candidate_edges_count=len(cand_edges),
        added_transitions=added,
        removed_transitions=removed,
        is_empty=is_empty,
        auto_merge_refactor_allowed=is_empty,
    )


@dataclass(frozen=True)
class ElicitedScenario:
    id: str
    signature: str
    sequence: list[str]
    resulting_state: str


_DOMAIN_AGNOSTIC_INTEREST_SIGNALS = (
    "denied",
    "deny",
    "forbid",
    "rejected",
    "reject",
    "conflict",
    "pending",
    "reconcil",
    "compensat",
    "rollback",
    "fallback",
    "disconnect",
    "unplug",
    "detach",
    "kill",
    "terminate",
    "disable",
    "revoke",
    "suspend",
    "cancel",
    "delete",
    "erase",
    "purge",
    "drop",
    "outage",
    "timeout",
    "stale",
    "drift",
    "error",
    "fail",
    "webhook",
    "agent",
    "attack",
)


def is_interesting_step_default(label: str, outcome: str, fault_label: str | None = None) -> bool:
    if fault_label:
        return True
    hay = f"{label} {outcome}".lower()
    return any(tok in hay for tok in _DOMAIN_AGNOSTIC_INTEREST_SIGNALS)


def elicit_ambiguous_scenarios(
    system: SimulatableSystem[W, A],
    max_scenarios: int = 3,
    seeds: int = 60,
    is_interesting: Callable[[str, str, str | None, W], bool] | None = None,
) -> list[ElicitedScenario]:
    known = set(system.known_scenario_signatures)
    found: dict[str, ElicitedScenario] = {}
    for seed in range(1, seeds + 1):
        if len(found) >= max_scenarios:
            break
        rng = create_seeded_rng((seed * 1013904223) & 0xFFFFFFFF)
        world = system.init_world()
        seq: list[str] = []
        interesting = False
        recorded = False
        for step_idx in range(1, 6):
            candidates = system.generate_actions(world)
            if not candidates:
                break
            act = candidates[int(rng() * len(candidates))]
            fmode: FaultMode = "normal"
            if rng() < 0.35:
                fmode = "duplicate_webhook" if rng() < 0.5 else "ambiguous_timeout_succeeded"
            label = system.describe_action(act)
            outcome, flabel = system.step(world, act, fmode)
            if is_interesting_step_default(label, outcome, flabel) or (
                is_interesting is not None and is_interesting(label, outcome, flabel, world)
            ):
                interesting = True
            seq.append(f"{label} [{flabel}]" if flabel else label)
            system.reconcile(world, 6)
            if step_idx >= 3 and interesting:
                sig = " -> ".join(seq)
                if sig not in known and sig not in found:
                    found[sig] = ElicitedScenario(
                        id=f"SCEN-{len(found) + 1}",
                        signature=sig,
                        sequence=list(seq),
                        resulting_state=system.observable_summary(world),
                    )
                    recorded = True
                    break
        if not recorded and len(seq) >= 2 and interesting and len(found) < max_scenarios:
            sig = " -> ".join(seq)
            if sig not in known and sig not in found:
                found[sig] = ElicitedScenario(
                    id=f"SCEN-{len(found) + 1}",
                    signature=sig,
                    sequence=list(seq),
                    resulting_state=system.observable_summary(world),
                )
    return list(found.values())
