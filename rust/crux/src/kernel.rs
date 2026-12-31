//! The kernel: a pure function from (state, command) to (state, effects, logs).
//!
//!   guard  -> built-in denials (anonymous, cross-tenant, unverified webhook) + app policy
//!   run    -> the action, on a private copy of the state
//!   vet    -> every effect must target a declared cloud, op, and field
//!   mask   -> logs are masked deeply by field sensitivity and scrubbed of input secrets
//!
//! This mirrors the TypeScript kernel. The verifier simulates an application through
//! this code, so what is simulated is what runs in production.

use crate::model::*;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value};

pub const MASKED_PII: &str = "[pii]";
pub const MASKED_SECRET: &str = "[secret]";
pub const MASKED_UNKNOWN: &str = "[unclassified]";

#[derive(Debug, Serialize)]
pub struct DispatchResult {
    pub state: Value,
    pub outcome: String,
    pub denied: bool,
    pub effects: Vec<Effect>,
    pub logs: Vec<Value>,
    /// Data the action hands back to its caller.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<Value>,
}

type Levels = Vec<(String, Level)>;

fn level_of(levels: &Levels, key: &str) -> Option<Level> {
    levels.iter().find(|(name, _)| name == key).map(|(_, level)| *level)
}

/// Field sensitivity for the whole app: the strictest level wins.
pub fn field_levels<S>(app: &App<S>) -> Levels {
    let mut merged: Levels = Vec::new();
    let sources = std::iter::once(&app.fields).chain(app.clouds.iter().map(|cloud| &cloud.fields));
    for source in sources {
        for (name, level) in source {
            match merged.iter_mut().find(|(existing, _)| existing == name) {
                Some(entry) if *level > entry.1 => entry.1 = *level,
                Some(_) => {}
                None => merged.push((name.to_string(), *level)),
            }
        }
    }
    merged
}

/// Every string stored under a `pii` or `secret` key, at any depth, in first-seen order.
pub fn sensitive_values(value: &Value, levels: &Levels) -> Vec<String> {
    fn walk(value: &Value, sensitive: bool, levels: &Levels, out: &mut Vec<String>) {
        match value {
            Value::String(text) => {
                if sensitive && text.chars().count() >= 4 && !out.contains(text) {
                    out.push(text.clone());
                }
            }
            Value::Array(items) => items.iter().for_each(|item| walk(item, sensitive, levels, out)),
            Value::Object(map) => {
                for (key, child) in map {
                    let level = level_of(levels, key);
                    walk(child, sensitive || level == Some(Level::Pii) || level == Some(Level::Secret), levels, out);
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(value, false, levels, &mut out);
    out
}

/// Deep masking, closed by default: a value shows only under a public or internal key.
pub fn mask(record: &Value, levels: &[(String, Level)], tainted: &[String]) -> Value {
    fn walk(value: &Value, level: Option<Level>, levels: &[(String, Level)], tainted: &[String]) -> Value {
        match value {
            Value::Array(items) => Value::Array(items.iter().map(|item| walk(item, level, levels, tainted)).collect()),
            Value::Object(map) => {
                let mut out = Map::new();
                for (key, child) in map {
                    let own = levels.iter().find(|(name, _)| name == key).map(|(_, found)| *found);
                    out.insert(key.clone(), walk(child, own.or(level), levels, tainted));
                }
                Value::Object(out)
            }
            Value::Null => Value::Null,
            other => match level {
                Some(Level::Secret) => Value::String(MASKED_SECRET.into()),
                Some(Level::Pii) => Value::String(MASKED_PII.into()),
                None => Value::String(MASKED_UNKNOWN.into()),
                Some(_) => match other {
                    Value::String(text) => {
                        let mut clean = text.clone();
                        for value in tainted {
                            if clean.contains(value.as_str()) {
                                clean = clean.replace(value.as_str(), MASKED_PII);
                            }
                        }
                        Value::String(clean)
                    }
                    _ => other.clone(),
                },
            },
        }
    }
    walk(record, None, levels, tainted)
}

/// Built-in denials that no policy can loosen, followed by the application policy.
pub fn guard<S>(app: &App<S>, who: &Principal, action: &str, tenant: &str) -> Decision {
    let is_open = app.open.contains(&action);
    if who.kind == "anonymous" && !is_open {
        return deny("anonymous");
    }
    if who.kind == "webhook" && who.verified != Some(true) {
        return deny("unverified_webhook");
    }
    if (who.kind == "user" || who.kind == "agent") && who.tenant.as_deref() != Some(tenant) && !is_open {
        return deny("cross_tenant");
    }
    let decision = (app.policy)(who, action, tenant);
    if decision.allow {
        decision
    } else if decision.reason.is_empty() {
        deny("denied")
    } else {
        decision
    }
}

fn vet<S>(app: &App<S>, effect: &Effect, action: &str) -> Result<(), String> {
    let fail = |why: String| Err(format!("CruxError: Action \"{action}\" emitted an invalid effect: {why}."));
    let Some(cloud) = app.clouds.iter().find(|candidate| candidate.name == effect.cloud) else {
        return fail(format!("cloud \"{}\" is not declared", effect.cloud));
    };
    if !cloud.ops.contains(&effect.op.as_str()) {
        return fail(format!("op \"{}\" is not declared on \"{}\"", effect.op, cloud.name));
    }
    if effect.key.is_empty() {
        return fail("missing idempotency key".into());
    }
    for field in effect.input.keys() {
        if !cloud.fields.iter().any(|(name, _)| name == field) {
            return fail(format!("field \"{}\" is not declared on \"{}\"", field, cloud.name));
        }
    }
    if let Some(reply) = &effect.reply {
        if !app.actions.iter().any(|candidate| candidate.name == reply) {
            return fail(format!("reply action \"{reply}\" is not declared"));
        }
    }
    Ok(())
}

fn audit_levels() -> Levels {
    ["event", "action", "actor", "outcome"].iter().map(|name| (name.to_string(), Level::Public)).collect()
}

/// The single entry point. Pure: same inputs, same outputs.
pub fn dispatch<S: Serialize + DeserializeOwned>(app: &App<S>, state: Value, command: &Command, clock: Clock) -> Result<DispatchResult, String> {
    let tenant = command.tenant.clone().unwrap_or_else(|| app.tenant.to_string());
    let input = command.input.clone().unwrap_or_else(|| json!({}));
    let levels = field_levels(app);
    let tainted = sensitive_values(&input, &levels);
    let audit = |outcome: &str| {
        mask(&json!({ "event": "dispatch", "action": command.action, "actor": command.who.kind, "outcome": outcome }), &audit_levels(), &[])
    };
    let denied = |state: Value, outcome: String| {
        let logs = vec![audit(&outcome)];
        Ok(DispatchResult { state, outcome, denied: true, effects: Vec::new(), logs, output: None })
    };

    let Some(action) = app.actions.iter().find(|candidate| candidate.name == command.action) else {
        return denied(state, "denied:unknown_action".into());
    };
    let decision = guard(app, &command.who, &command.action, &tenant);
    if !decision.allow {
        return denied(state, format!("denied:{}", decision.reason));
    }

    let typed: S = serde_json::from_value(state).map_err(|error| format!("CruxError: the state does not match the application's state type: {error}"))?;
    let ctx = Ctx { who: command.who.clone(), tenant, now: clock.now, seq: clock.seq };
    let step = (action.run)(typed, input, &ctx);
    for effect in &step.effects {
        vet(app, effect, action.name)?;
    }
    let mut logs = vec![audit(&step.outcome)];
    logs.extend(step.log.iter().map(|record| mask(record, &levels, &tainted)));
    let state = serde_json::to_value(&step.state).map_err(|error| format!("CruxError: the state is not plain JSON: {error}"))?;
    Ok(DispatchResult { state, outcome: step.outcome, denied: false, effects: step.effects, logs, output: step.output })
}

/// Principals every app is tested against, whatever its own personas are.
/// The first outside part that differs between two states, if any.
pub fn changed_outside<S>(app: &App<S>, before: &Value, after: &Value) -> Option<&'static str> {
    app.outside.iter().map(|(part, _)| *part).find(|part| before.get(part) != after.get(part))
}

pub fn builtin_adversaries(tenant: &str) -> Vec<(String, Principal)> {
    vec![
        ("!anonymous".into(), Principal::new("anonymous", "anon")),
        ("!other-tenant-owner".into(), Principal::new("user", "intruder").tenant(&format!("{tenant}~other")).roles(&["owner", "admin"])),
        ("!unverified-webhook".into(), Principal::new("webhook", "spoof").verified(false)),
    ]
}

/// Who may do what: every action against every persona and built-in adversary.
pub fn policy_matrix<S>(app: &App<S>) -> Value {
    let mut people: Vec<(String, Principal)> = app.personas.iter().map(|(name, who)| (name.to_string(), who.clone())).collect();
    people.extend(builtin_adversaries(app.tenant));
    let mut cells = Map::new();
    for action in &app.actions {
        let mut row = Map::new();
        for (name, who) in &people {
            let decision = guard(app, who, action.name, app.tenant);
            row.insert(name.clone(), Value::String(if decision.allow { "allow".into() } else { decision.reason }));
        }
        cells.insert(action.name.to_string(), Value::Object(row));
    }
    json!({
        "personas": people.iter().map(|(name, _)| name.clone()).collect::<Vec<_>>(),
        "actions": app.actions.iter().map(|action| action.name).collect::<Vec<_>>(),
        "cells": cells,
    })
}
