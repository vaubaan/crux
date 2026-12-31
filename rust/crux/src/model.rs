//! The data model: what an application is made of.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// How sensitive a field is. Fields without a level are masked.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Public,
    Internal,
    Pii,
    Secret,
}

/// Who is asking. `kind` is one of user, agent, webhook, system, anonymous.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Principal {
    pub kind: String,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tenant: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roles: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scopes: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verified: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved: Option<bool>,
    /// Agents: id of the person the agent acts for. Policies and laws may rely on it.
    #[serde(default, rename = "onBehalfOf", skip_serializing_if = "Option::is_none")]
    pub on_behalf_of: Option<String>,
}

impl Principal {
    pub fn new(kind: &str, id: &str) -> Self {
        Principal { kind: kind.into(), id: id.into(), tenant: None, roles: None, scopes: None, verified: None, approved: None, on_behalf_of: None }
    }
    pub fn tenant(mut self, tenant: &str) -> Self {
        self.tenant = Some(tenant.into());
        self
    }
    pub fn roles(mut self, roles: &[&str]) -> Self {
        self.roles = Some(roles.iter().map(|role| role.to_string()).collect());
        self
    }
    pub fn scopes(mut self, scopes: &[&str]) -> Self {
        self.scopes = Some(scopes.iter().map(|scope| scope.to_string()).collect());
        self
    }
    pub fn approved(mut self, approved: bool) -> Self {
        self.approved = Some(approved);
        self
    }
    pub fn verified(mut self, verified: bool) -> Self {
        self.verified = Some(verified);
        self
    }
    pub fn on_behalf_of(mut self, person: &str) -> Self {
        self.on_behalf_of = Some(person.into());
        self
    }
    pub fn has_role(&self, role: &str) -> bool {
        self.roles.as_ref().is_some_and(|roles| roles.iter().any(|item| item == role))
    }
    pub fn has_scope(&self, scope: &str) -> bool {
        self.scopes.as_ref().is_some_and(|scopes| scopes.iter().any(|item| item == scope))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Decision {
    pub allow: bool,
    pub reason: String,
}

pub fn allow(reason: &str) -> Decision {
    Decision { allow: true, reason: reason.into() }
}

pub fn deny(reason: &str) -> Decision {
    Decision { allow: false, reason: reason.into() }
}

/// A request to the outside world, described as data. The kernel never performs I/O.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Effect {
    pub cloud: String,
    pub op: String,
    /// Idempotency key: the same key must never produce two side effects.
    pub key: String,
    pub input: Map<String, Value>,
    /// Action that receives the result as an `EffectReply`. None for fire-and-forget.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply: Option<String>,
}

impl Effect {
    pub fn new(cloud: &str, op: &str, key: impl Into<String>, input: Value) -> Self {
        let input = match input {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        Effect { cloud: cloud.into(), op: op.into(), key: key.into(), input, reply: None }
    }
    pub fn reply(mut self, action: &str) -> Self {
        self.reply = Some(action.into());
        self
    }
}

/// What a reply action receives: status is ok, error or timeout.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EffectReply {
    pub key: String,
    pub status: String,
    #[serde(default)]
    pub result: Value,
}

/// What an action knows about the call. Never read the wall clock: use `now`.
#[derive(Clone, Debug)]
pub struct Ctx {
    pub who: Principal,
    pub tenant: String,
    pub now: u64,
    pub seq: u64,
}

/// What an action returns.
pub struct Step<S> {
    pub state: S,
    pub outcome: String,
    pub effects: Vec<Effect>,
    pub log: Vec<Value>,
    /// Data handed back to the caller: an identifier just created, the rows of a read.
    pub output: Option<Value>,
}

impl<S> Step<S> {
    pub fn new(state: S, outcome: &str) -> Self {
        Step { state, outcome: outcome.into(), effects: Vec::new(), log: Vec::new(), output: None }
    }
    pub fn effects(mut self, effects: Vec<Effect>) -> Self {
        self.effects = effects;
        self
    }
    pub fn log(mut self, log: Vec<Value>) -> Self {
        self.log = log;
        self
    }
    pub fn output(mut self, output: Value) -> Self {
        self.output = Some(output);
        self
    }
}

pub struct Action<S> {
    pub name: &'static str,
    pub about: &'static str,
    pub run: fn(S, Value, &Ctx) -> Step<S>,
}

pub struct Cloud {
    pub name: &'static str,
    pub about: &'static str,
    pub ops: Vec<&'static str>,
    /// Every field that may be sent to this cloud, with its sensitivity.
    pub fields: Vec<(&'static str, Level)>,
}

/// What the last dispatch did. Lets laws talk about who changed the state.
#[derive(Clone, Debug, Deserialize)]
pub struct LastStep {
    pub action: String,
    pub input: Value,
    pub who: Principal,
    pub tenant: String,
    pub outcome: String,
    pub denied: bool,
    pub changed: bool,
    /// What the action handed back to its caller, if anything.
    #[serde(default)]
    pub output: Option<Value>,
}

/// Everything a law or a scenario may look at.
pub struct World<S> {
    pub state: S,
    /// State of each simulated cloud, keyed by cloud name.
    pub clouds: Map<String, Value>,
    /// Log records already masked by the kernel.
    pub logs: Vec<Value>,
    pub now: u64,
    pub last: Option<LastStep>,
    /// The state before `last`: compare it with `state` for laws on what may never change. `None` before the first step.
    pub prev: Option<S>,
    /// Every command dispatched so far in this run, oldest first, `last` included: replies, events and denied commands too.
    pub history: Vec<LastStep>,
}

impl<S> World<S> {
    /// The state of one simulated cloud, typed.
    pub fn cloud<C: DeserializeOwned + Default>(&self, name: &str) -> C {
        self.clouds.get(name).cloned().and_then(|value| serde_json::from_value(value).ok()).unwrap_or_default()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum When {
    /// After every step.
    Always,
    /// Once nothing is in flight any more.
    Settled,
}

pub struct Law<S> {
    pub id: &'static str,
    /// One plain sentence a non-developer can approve.
    pub statement: &'static str,
    pub when: When,
    /// `Ok(())` when the law holds, otherwise the reason it does not.
    pub check: fn(&World<S>) -> Result<(), String>,
}

pub struct App<S> {
    pub name: &'static str,
    /// Default tenant used by simulations and the policy matrix.
    pub tenant: &'static str,
    pub init: fn() -> S,
    pub actions: Vec<Action<S>>,
    pub policy: fn(&Principal, &str, &str) -> Decision,
    /// Named principals used by the policy matrix and by scenarios.
    pub personas: Vec<(&'static str, Principal)>,
    /// Actions reachable without a tenant match (public endpoints).
    pub open: Vec<&'static str>,
    pub clouds: Vec<Cloud>,
    /// Sensitivity of fields that appear in action inputs and logs.
    pub fields: Vec<(&'static str, Level)>,
    pub laws: Vec<Law<S>>,
    /// Top-level keys of the state another flow owns, each with one sentence saying who.
    /// No action may change them; only the simulation's `environment` does. A part leaves
    /// this list the day the app owns a copy of it. `vec![]` when the app owns its whole state.
    pub outside: Vec<(&'static str, &'static str)>,
}

impl<S> App<S> {
    /// Checks the declaration itself: unique names, no reserved law id.
    pub fn validate(&self) -> Result<(), String> {
        let mut names: Vec<&str> = Vec::new();
        for action in &self.actions {
            if names.contains(&action.name) {
                return Err(format!("Duplicate action \"{}\".", action.name));
            }
            names.push(action.name);
        }
        let mut ids: Vec<&str> = Vec::new();
        for law in &self.laws {
            if law.id.starts_with("crux/") {
                return Err(format!("Law id \"{}\" uses the reserved \"crux/\" prefix.", law.id));
            }
            if ids.contains(&law.id) {
                return Err(format!("Duplicate law \"{}\".", law.id));
            }
            ids.push(law.id);
        }
        for name in &self.open {
            if !names.contains(name) {
                return Err(format!("Open action \"{}\" is not declared.", name));
            }
        }
        for (part, about) in &self.outside {
            if about.trim().is_empty() {
                return Err(format!("Outside part \"{part}\" needs one sentence saying who owns it."));
            }
        }
        Ok(())
    }
}

/// Something that could happen next in a simulation.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Candidate {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    #[serde(rename = "as")]
    pub who: Principal,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tenant: Option<String>,
}

impl Candidate {
    pub fn new(action: &str, who: &Principal) -> Self {
        Candidate { label: None, action: action.into(), input: None, who: who.clone(), tenant: None }
    }
    pub fn label(mut self, label: impl Into<String>) -> Self {
        self.label = Some(label.into());
        self
    }
    pub fn input(mut self, input: Value) -> Self {
        self.input = Some(input);
        self
    }
}

/// A change of the outside world: the outside part `part` takes `value`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Change {
    pub label: String,
    pub part: String,
    pub value: Value,
}

impl Change {
    pub fn new(label: impl Into<String>, part: &str, value: impl Serialize) -> Self {
        Change { label: label.into(), part: part.into(), value: serde_json::to_value(value).unwrap_or(Value::Null) }
    }
}

/// What a fake cloud answers: its new state, a result, and events it emits.
pub struct FakeReply<C> {
    pub cloud: C,
    pub result: Value,
    /// Set to answer as a provider that failed: the reply action receives status "error".
    pub error: Option<String>,
    pub events: Vec<Candidate>,
}

impl<C> FakeReply<C> {
    pub fn new(cloud: C) -> Self {
        FakeReply { cloud, result: Value::Null, error: None, events: Vec::new() }
    }
    pub fn result(mut self, result: Value) -> Self {
        self.result = result;
        self
    }
    /// Answers as a provider that failed, with this text as the result of the reply.
    pub fn error(mut self, message: &str) -> Self {
        self.error = Some(message.to_string());
        self
    }
}

type FakeHandle = Box<dyn Fn(Value, &Effect) -> Result<FakeReply<Value>, String>>;

/// An in-memory model of a provider. `handle` is a pure reducer.
pub struct Fake {
    pub init: Box<dyn Fn() -> Value>,
    pub handle: FakeHandle,
}

impl Fake {
    pub fn new<C: Serialize + DeserializeOwned + 'static>(init: fn() -> C, handle: fn(C, &Effect) -> FakeReply<C>) -> Self {
        Fake {
            init: Box::new(move || serde_json::to_value(init()).unwrap_or(Value::Null)),
            handle: Box::new(move |state, effect| {
                let typed: C = serde_json::from_value(state).map_err(|error| format!("fake state does not match its type: {error}"))?;
                let reply = handle(typed, effect);
                let cloud = serde_json::to_value(reply.cloud).map_err(|error| error.to_string())?;
                Ok(FakeReply { cloud, result: reply.result, error: reply.error, events: reply.events })
            }),
        }
    }
}

pub struct Sim<S> {
    pub app: App<S>,
    pub fakes: Vec<(&'static str, Fake)>,
    /// What could happen next, given the current world.
    pub scenarios: fn(&World<S>) -> Vec<Candidate>,
    /// Background jobs to run while settling (reconcilers, sweepers).
    pub settle: fn(&World<S>) -> Vec<Candidate>,
    /// How the outside parts of the app may change next. `|_| vec![]` without outside parts.
    pub environment: fn(&World<S>) -> Vec<Change>,
}

/// One command for the kernel.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Command {
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    pub who: Principal,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tenant: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Clock {
    pub now: u64,
    pub seq: u64,
}
