"""The kernel: a pure function from (state, command) to (state, effects, logs).

    guard  -> built-in denials (anonymous, cross-tenant, unverified webhook) + app policy
    run    -> the action, on a private copy of the state
    vet    -> every effect must target a declared cloud, op, and field
    mask   -> logs are masked deeply by field sensitivity and scrubbed of input secrets

This mirrors the TypeScript kernel. The verifier simulates an application through this
code, so what is simulated is what runs in production.
"""
import json

from .model import App, CruxError, Ctx

MASKED = {"pii": "[pii]", "secret": "[secret]", "unknown": "[unclassified]"}
_RANK = {"public": 0, "internal": 1, "pii": 2, "secret": 3}
_AUDIT_LEVELS = {"event": "public", "action": "public", "actor": "public", "outcome": "public"}


def clone(value):
    """Deep copy through JSON, which also rejects anything that is not plain data."""
    try:
        return json.loads(json.dumps(value, allow_nan=False))
    except (TypeError, ValueError) as error:
        raise CruxError("not_json", f"Value is not plain JSON: {error}") from None


def field_levels(app: App):
    """Field sensitivity for the whole app: the strictest level wins."""
    merged = {}
    for source in [app.fields, *[cloud.fields for cloud in app.clouds]]:
        for name, level in source.items():
            current = merged.get(name)
            if current is None or _RANK[level] > _RANK[current]:
                merged[name] = level
    return merged


def sensitive_values(value, levels, out=None):
    """Every string stored under a `pii` or `secret` key, at any depth, in first-seen order."""
    out = [] if out is None else out

    def walk(item, sensitive):
        if isinstance(item, str):
            if sensitive and len(item) >= 4 and item not in out:
                out.append(item)
        elif isinstance(item, list):
            for child in item:
                walk(child, sensitive)
        elif isinstance(item, dict):
            for key, child in item.items():
                walk(child, sensitive or levels.get(key) in ("pii", "secret"))

    walk(value, False)
    return out


def mask(record, levels, tainted=()):
    """Deep masking, closed by default: a value shows only under a public or internal key."""

    def scrub(text):
        for value in tainted:
            if value in text:
                text = text.replace(value, MASKED["pii"])
        return text

    def walk(value, level):
        if isinstance(value, list):
            return [walk(item, level) for item in value]
        if isinstance(value, dict):
            return {key: walk(child, levels.get(key, level)) for key, child in value.items()}
        if value is None:
            return None
        if level == "secret":
            return MASKED["secret"]
        if level == "pii":
            return MASKED["pii"]
        if level is None:
            return MASKED["unknown"]
        return scrub(value) if isinstance(value, str) else value

    return walk(record, None)


def guard(app: App, who, action: str, tenant: str):
    """Built-in denials that no policy can loosen, followed by the application policy."""
    is_open = action in app.open
    kind = who.get("kind")
    if kind == "anonymous" and not is_open:
        return {"allow": False, "reason": "anonymous"}
    if kind == "webhook" and who.get("verified") is not True:
        return {"allow": False, "reason": "unverified_webhook"}
    if kind in ("user", "agent") and who.get("tenant") != tenant and not is_open:
        return {"allow": False, "reason": "cross_tenant"}
    decision = app.policy(who, action, tenant)
    if decision.get("allow") is True:
        return {"allow": True, "reason": decision.get("reason", "")}
    return {"allow": False, "reason": decision.get("reason") or "denied"}


def _vet(app: App, item, action: str):
    def fail(why):
        raise CruxError("bad_effect", f'Action "{action}" emitted an invalid effect: {why}.')

    cloud = next((candidate for candidate in app.clouds if candidate.name == item.get("cloud")), None)
    if cloud is None:
        fail(f'cloud "{item.get("cloud")}" is not declared')
    if item.get("op") not in cloud.ops:
        fail(f'op "{item.get("op")}" is not declared on "{cloud.name}"')
    key = item.get("key")
    if not isinstance(key, str) or not key:
        fail("missing idempotency key")
    for name in item.get("input", {}):
        if name not in cloud.fields:
            fail(f'field "{name}" is not declared on "{cloud.name}"')
    reply = item.get("reply")
    if reply is not None and not any(candidate.name == reply for candidate in app.actions):
        fail(f'reply action "{reply}" is not declared')


def dispatch(app: App, state, command, clock):
    """The single entry point. Pure: same inputs, same outputs."""
    name = command["action"]
    who = command["who"]
    tenant = command.get("tenant")
    if tenant is None:
        tenant = app.tenant
    data = command.get("input")
    if data is None:
        data = {}
    levels = field_levels(app)
    tainted = sensitive_values(data, levels)

    def audit(outcome):
        return mask({"event": "dispatch", "action": name, "actor": who.get("kind"), "outcome": outcome}, _AUDIT_LEVELS)

    def denied(outcome):
        return {"state": state, "outcome": outcome, "denied": True, "effects": [], "logs": [audit(outcome)]}

    chosen = next((candidate for candidate in app.actions if candidate.name == name), None)
    if chosen is None:
        return denied("denied:unknown_action")
    decision = guard(app, who, name, tenant)
    if not decision["allow"]:
        return denied(f'denied:{decision["reason"]}')

    ctx = Ctx(who=who, tenant=tenant, now=clock["now"], seq=clock["seq"])
    result = chosen.run(clone(state), clone(data), ctx)
    if not isinstance(result, dict) or not isinstance(result.get("outcome"), str):
        raise CruxError("bad_step", f'Action "{name}" must return step(state, outcome).')
    result = clone(result)
    effects = list(result.get("effects") or [])
    for item in effects:
        _vet(app, item, name)
    logs = [audit(result["outcome"])] + [mask(record, levels, tainted) for record in (result.get("log") or [])]
    done = {"state": result["state"], "outcome": result["outcome"], "denied": False, "effects": effects, "logs": logs}
    if result.get("output") is not None:
        done["output"] = clone(result["output"])
    return done


def changed_outside(app: App, before, after):
    """The first outside part that differs between two states, or None."""
    def read(state, part):
        return json.dumps(state.get(part), sort_keys=True, separators=(",", ":"))

    for part in app.outside:
        if read(before, part) != read(after, part):
            return part
    return None


def builtin_adversaries(tenant: str):
    return {
        "!anonymous": {"kind": "anonymous", "id": "anon"},
        "!other-tenant-owner": {"kind": "user", "id": "intruder", "tenant": f"{tenant}~other", "roles": ["owner", "admin"]},
        "!unverified-webhook": {"kind": "webhook", "id": "spoof", "verified": False},
    }


def policy_matrix(app: App):
    """Who may do what: every action against every persona and built-in adversary."""
    people = {**app.personas, **builtin_adversaries(app.tenant)}
    cells = {}
    for item in app.actions:
        row = {}
        for name, who in people.items():
            decision = guard(app, who, item.name, app.tenant)
            row[name] = "allow" if decision["allow"] else decision["reason"]
        cells[item.name] = row
    return {"personas": list(people), "actions": [item.name for item in app.actions], "cells": cells}
