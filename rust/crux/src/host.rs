//! Answers the verifier's questions about a simulation, one JSON request at a time.
//!
//! The simulation engine lives in the verifier. It asks this side to dispatch a command
//! through the kernel, to evaluate laws, to run a fake cloud, and to list scenarios.

use crate::kernel;
use crate::model::*;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

pub trait Host {
    fn handle(&self, request: &str) -> String;
    /// The name of the app this simulation drives.
    fn name(&self) -> &'static str;
}

#[derive(Deserialize)]
struct RawWorld {
    state: Value,
    clouds: Map<String, Value>,
    logs: Vec<Value>,
    now: u64,
    #[serde(default)]
    last: Option<LastStep>,
    #[serde(default)]
    prev: Option<Value>,
    #[serde(default)]
    history: Vec<LastStep>,
}

fn world<S: DeserializeOwned>(raw: Value) -> Result<World<S>, String> {
    let raw: RawWorld = serde_json::from_value(raw).map_err(|error| format!("CruxError: malformed world: {error}"))?;
    let state = serde_json::from_value(raw.state).map_err(|error| format!("CruxError: the state does not match the application's state type: {error}"))?;
    let prev = match raw.prev {
        Some(prev) => Some(serde_json::from_value(prev).map_err(|error| format!("CruxError: the previous state does not match the application's state type: {error}"))?),
        None => None,
    };
    Ok(World { state, clouds: raw.clouds, logs: raw.logs, now: raw.now, last: raw.last, prev, history: raw.history })
}

fn levels(fields: &[(&'static str, Level)]) -> Value {
    Value::Object(fields.iter().map(|(name, level)| (name.to_string(), json!(level))).collect())
}

fn describe<S: Serialize>(sim: &Sim<S>) -> Result<Value, String> {
    let app = &sim.app;
    app.validate().map_err(|error| format!("CruxError: {error}"))?;
    let mut fakes = Map::new();
    for cloud in &app.clouds {
        let Some((_, fake)) = sim.fakes.iter().find(|(name, _)| *name == cloud.name) else {
            return Err(format!("CruxError: Cloud \"{}\" has no fake.", cloud.name));
        };
        fakes.insert(cloud.name.to_string(), (fake.init)());
    }
    let personas: Map<String, Value> = app.personas.iter().map(|(name, who)| (name.to_string(), json!(who))).collect();
    Ok(json!({
        "app": {
            "name": app.name,
            "tenant": app.tenant,
            "actions": app.actions.iter().map(|action| json!({ "name": action.name, "about": action.about })).collect::<Vec<_>>(),
            "personas": personas,
            "open": app.open,
            "clouds": app.clouds.iter().map(|cloud| json!({ "name": cloud.name, "about": cloud.about, "ops": cloud.ops, "fields": levels(&cloud.fields) })).collect::<Vec<_>>(),
            "fields": levels(&app.fields),
            "laws": app.laws.iter().map(|law| json!({ "id": law.id, "statement": law.statement, "when": if law.when == When::Always { "always" } else { "settled" } })).collect::<Vec<_>>(),
            "outside": app.outside.iter().map(|(part, about)| (part.to_string(), json!(about))).collect::<Map<String, Value>>(),
        },
        "environment": !app.outside.is_empty(),
        "init": serde_json::to_value((app.init)()).map_err(|error| error.to_string())?,
        "fakes": fakes,
    }))
}

fn answer<S: Serialize + DeserializeOwned>(sim: &Sim<S>, mut request: Value) -> Result<Value, String> {
    let op = request["op"].as_str().unwrap_or("").to_string();
    let app = &sim.app;
    let mut take = |key: &str| request.get_mut(key).map(Value::take).unwrap_or(Value::Null);
    let parse = |what: &str, error: serde_json::Error| format!("CruxError: malformed {what}: {error}");
    match op.as_str() {
        "dispatch" => {
            let command: Command = serde_json::from_value(take("command")).map_err(|error| parse("command", error))?;
            let clock: Clock = serde_json::from_value(take("clock")).map_err(|error| parse("clock", error))?;
            let result = kernel::dispatch(app, take("state"), &command, clock)?;
            serde_json::to_value(result).map_err(|error| error.to_string())
        }
        "laws" => {
            let when = if take("when") == "settled" { When::Settled } else { When::Always };
            let view: World<S> = world(take("world"))?;
            let mut out = Vec::new();
            for law in app.laws.iter().filter(|law| law.when == when) {
                match (law.check)(&view) {
                    Ok(()) => out.push(json!([law.id, true])),
                    Err(reason) => {
                        out.push(json!([law.id, reason]));
                        break;
                    }
                }
            }
            Ok(Value::Array(out))
        }
        "fake" => {
            let name = take("cloud");
            let effect: Effect = serde_json::from_value(take("effect")).map_err(|error| parse("effect", error))?;
            let Some((_, fake)) = sim.fakes.iter().find(|(cloud, _)| Some(*cloud) == name.as_str()) else {
                return Err(format!("CruxError: no fake for cloud {name}"));
            };
            let reply = (fake.handle)(take("state"), &effect).map_err(|error| format!("CruxError: {error}"))?;
            Ok(json!({ "cloud": reply.cloud, "result": reply.result, "error": reply.error, "events": reply.events }))
        }
        "scenarios" => Ok(json!((sim.scenarios)(&world(take("world"))?))),
        "settle" => Ok(json!((sim.settle)(&world(take("world"))?))),
        "environment" => Ok(json!((sim.environment)(&world(take("world"))?))),
        "guard" => {
            let who: Principal = serde_json::from_value(take("who")).map_err(|error| parse("principal", error))?;
            let action = take("action");
            let tenant = take("tenant");
            Ok(json!(kernel::guard(app, &who, action.as_str().unwrap_or(""), tenant.as_str().unwrap_or(""))))
        }
        "describe" => describe(sim),
        other => Err(format!("CruxError: unknown request: {other}")),
    }
}

impl<S: Serialize + DeserializeOwned> Host for Sim<S> {
    fn handle(&self, request: &str) -> String {
        let reply = match serde_json::from_str::<Value>(request) {
            Ok(request) => match answer(self, request) {
                Ok(result) => json!({ "r": result }),
                Err(error) => json!({ "e": error }),
            },
            Err(error) => json!({ "e": format!("CruxError: unreadable request: {error}") }),
        };
        reply.to_string()
    }

    fn name(&self) -> &'static str {
        self.app.name
    }
}

/// Which exported simulation answers: the one whose app has the requested name. Without a
/// name (a config that gives `sim` alone) the crate must export exactly one.
pub fn choose(hosts: &[Box<dyn Host>], name: Option<&str>) -> Result<usize, String> {
    let names = || hosts.iter().map(|host| host.name()).collect::<Vec<_>>().join(", ");
    match name {
        Some(name) => hosts.iter().position(|host| host.name() == name).ok_or_else(|| {
            format!("The crate exports no simulation of the app \"{name}\" (it exports: {}). crux::export! lists one simulation per app.", names())
        }),
        None if hosts.len() == 1 => Ok(0),
        None => Err(format!("The crate exports {} simulations ({}): list them in crux.config.json under \"apps\", with their names.", hosts.len(), names())),
    }
}

/// `crux_select`: reads `{ "app": name | null }` and remembers the choice.
pub fn select(hosts: &[Box<dyn Host>], selected: &std::cell::Cell<usize>, pointer: *mut u8, len: usize) -> u64 {
    // The request buffer was handed out by `alloc` with exactly this capacity.
    let request = unsafe { Vec::from_raw_parts(pointer, len, len.max(1)) };
    let name = serde_json::from_slice::<Value>(&request).ok().and_then(|value| value["app"].as_str().map(str::to_string));
    let reply = match choose(hosts, name.as_deref()) {
        Ok(index) => {
            selected.set(index);
            json!({ "r": null })
        }
        Err(error) => json!({ "e": error }),
    };
    #[allow(static_mut_refs)]
    unsafe {
        RESPONSE = reply.to_string().into_bytes();
        pack(&RESPONSE)
    }
}

// --- WebAssembly glue: memory is owned by this side, the verifier copies in and out ------

static mut RESPONSE: Vec<u8> = Vec::new();
static mut PANIC: Vec<u8> = Vec::new();

pub fn alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1));
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

fn pack(bytes: &[u8]) -> u64 {
    ((bytes.as_ptr() as u64) << 32) | bytes.len() as u64
}

pub fn call(host: &dyn Host, pointer: *mut u8, len: usize) -> u64 {
    static HOOK: std::sync::Once = std::sync::Once::new();
    HOOK.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            let payload = info.payload();
            let message = payload.downcast_ref::<&str>().map(|text| text.to_string()).or_else(|| payload.downcast_ref::<String>().cloned()).unwrap_or_else(|| "panic".to_string());
            #[allow(static_mut_refs)]
            unsafe {
                PANIC = message.into_bytes();
            }
        }));
    });
    crate::cx::reset_budget();
    // The request buffer was handed out by `alloc` with exactly this capacity.
    let request = unsafe { Vec::from_raw_parts(pointer, len, len.max(1)) };
    let reply = host.handle(std::str::from_utf8(&request).unwrap_or(""));
    #[allow(static_mut_refs)]
    unsafe {
        RESPONSE = reply.into_bytes();
        pack(&RESPONSE)
    }
}

/// The message of the panic that just trapped, if any.
pub fn panic_message() -> u64 {
    #[allow(static_mut_refs)]
    unsafe {
        pack(&PANIC)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Serialize, Deserialize)]
    struct Count {
        n: u64,
    }

    #[derive(Default, Serialize, Deserialize)]
    struct Down {
        calls: u64,
    }

    fn down(cloud: Down, _effect: &Effect) -> FakeReply<Down> {
        FakeReply::new(Down { calls: cloud.calls + 1 }).error("bank is down")
    }

    #[test]
    fn a_fake_can_answer_as_a_provider_that_failed() {
        let sim = Sim {
            app: App {
                name: "pay",
                tenant: "t",
                init: || Count { n: 0 },
                actions: vec![],
                policy: |_, _, _| allow("ok"),
                personas: vec![],
                open: vec![],
                clouds: vec![Cloud { name: "bank", about: "bank", ops: vec!["pay"], fields: vec![] }],
                fields: vec![],
                laws: vec![],
                outside: vec![],
            },
            fakes: vec![("bank", Fake::new(Down::default, down))],
            scenarios: |_| vec![],
            settle: |_| vec![],
            environment: |_| vec![],
        };
        let effect = json!({ "cloud": "bank", "op": "pay", "key": "k", "input": {} });
        let out = answer(&sim, json!({ "op": "fake", "cloud": "bank", "state": { "calls": 0 }, "effect": effect })).unwrap();
        assert_eq!(out["error"], "bank is down");
        assert_eq!(out["cloud"]["calls"], 1);
    }

    fn counter(name: &'static str) -> Sim<Count> {
        Sim {
            app: App {
                name,
                tenant: "t",
                init: || Count { n: 0 },
                actions: vec![],
                policy: |_, _, _| allow("ok"),
                personas: vec![],
                open: vec![],
                clouds: vec![],
                fields: vec![],
                laws: vec![],
                outside: vec![],
            },
            fakes: vec![],
            scenarios: |_| vec![],
            settle: |_| vec![],
            environment: |_| vec![],
        }
    }

    #[test]
    fn the_verifier_chooses_a_simulation_by_the_name_of_its_app() {
        let one: Vec<Box<dyn Host>> = vec![Box::new(counter("pipeline"))];
        assert_eq!(choose(&one, None), Ok(0), "one simulation needs no name");
        assert_eq!(choose(&one, Some("pipeline")), Ok(0));
        let error = choose(&one, Some("access")).unwrap_err();
        assert!(error.contains("no simulation of the app \"access\" (it exports: pipeline)"), "{error}");
        let two: Vec<Box<dyn Host>> = vec![Box::new(counter("pipeline")), Box::new(counter("access"))];
        assert_eq!(choose(&two, Some("access")), Ok(1));
        let error = choose(&two, None).unwrap_err();
        assert!(error.contains("exports 2 simulations (pipeline, access)"), "{error}");
    }

    #[test]
    fn a_world_carries_the_previous_state_and_the_history() {
        let step = |action: &str| json!({ "action": action, "input": {}, "who": { "kind": "user", "id": "u" }, "tenant": "t", "outcome": "ok", "denied": false, "changed": true });
        let raw = json!({ "state": { "n": 2 }, "clouds": {}, "logs": [], "now": 2, "last": step("add"), "prev": { "n": 1 }, "history": [step("open"), step("add")] });
        let view: World<Count> = world(raw).unwrap();
        assert_eq!(view.state.n, 2);
        assert_eq!(view.prev.map(|prev| prev.n), Some(1));
        assert_eq!(view.history.iter().map(|entry| entry.action.as_str()).collect::<Vec<_>>(), vec!["open", "add"]);
        let first: World<Count> = world(json!({ "state": { "n": 0 }, "clouds": {}, "logs": [], "now": 0 })).unwrap();
        assert!(first.prev.is_none() && first.history.is_empty(), "before the first step");
    }
}
