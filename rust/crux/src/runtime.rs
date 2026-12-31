//! Production runtime: the same kernel, real adapters.
//!
//!   load state -> kernel.dispatch -> save state + outbox -> run effects -> dispatch replies
//!
//! Commands are processed one at a time (`dispatch` takes `&mut self`), so the state
//! has a single writer.

use crate::kernel::{self, DispatchResult};
use crate::model::*;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;

/// Performs one effect against the real service.
/// `Err("timeout")` is reported as a timeout, any other error as a failure.
pub type Adapter = Box<dyn FnMut(&Effect) -> Result<Value, String>>;

pub trait Store {
    fn load(&mut self) -> Option<Value>;
    /// Must persist the state and the pending effects atomically.
    fn save(&mut self, state: &Value, outbox: &[Effect]);
}

/// For tests and demos. A real store must save state and outbox atomically.
#[derive(Default)]
pub struct MemoryStore {
    pub state: Option<Value>,
    pub outbox: Vec<Effect>,
}

impl Store for MemoryStore {
    fn load(&mut self) -> Option<Value> {
        self.state.clone()
    }
    fn save(&mut self, state: &Value, outbox: &[Effect]) {
        self.state = Some(state.clone());
        self.outbox = outbox.to_vec();
    }
}

pub struct Runtime<S, T: Store> {
    app: App<S>,
    adapters: Vec<(&'static str, Adapter)>,
    pub store: T,
    log: Option<Box<dyn FnMut(&Value)>>,
    now: Box<dyn FnMut() -> u64>,
    seq: u64,
}

pub fn create_runtime<S, T: Store>(app: App<S>, adapters: Vec<(&'static str, Adapter)>, store: T, now: Box<dyn FnMut() -> u64>) -> Runtime<S, T> {
    Runtime { app, adapters, store, log: None, now, seq: 0 }
}

impl<S: Serialize + DeserializeOwned, T: Store> Runtime<S, T> {
    pub fn with_log(mut self, log: Box<dyn FnMut(&Value)>) -> Self {
        self.log = Some(log);
        self
    }

    fn call(&mut self, effect: &Effect) -> Value {
        let reply = |status: &str, result: Value| json!({ "key": effect.key, "status": status, "result": result });
        let Some((_, adapter)) = self.adapters.iter_mut().find(|(cloud, _)| *cloud == effect.cloud) else {
            return reply("error", json!(format!("no adapter for {}", effect.cloud)));
        };
        match adapter(effect) {
            Ok(result) => reply("ok", result),
            Err(error) if error == "timeout" => reply("timeout", Value::Null),
            Err(error) => reply("error", json!(error)),
        }
    }

    /// Returns once the command and every effect and reply it triggered are processed.
    pub fn dispatch(&mut self, command: Command) -> Result<(String, bool), String> {
        let mut queue = VecDeque::from([command]);
        let mut answer = None;
        while let Some(current) = queue.pop_front() {
            let state = match self.store.load() {
                Some(state) => state,
                None => serde_json::to_value((self.app.init)()).map_err(|error| error.to_string())?,
            };
            self.seq += 1;
            let clock = Clock { now: (self.now)(), seq: self.seq };
            let DispatchResult { state, outcome, denied, effects, logs } = kernel::dispatch(&self.app, state, &current, clock)?;
            self.store.save(&state, &effects);
            if let Some(log) = self.log.as_mut() {
                logs.iter().for_each(|record| log(record));
            }
            answer.get_or_insert((outcome, denied));
            for effect in &effects {
                let reply = self.call(effect);
                if let Some(action) = &effect.reply {
                    queue.push_back(Command { action: action.clone(), input: Some(reply), who: Principal::new("system", "crux:reply"), tenant: None });
                }
            }
            if !effects.is_empty() {
                self.store.save(&state, &[]);
            }
        }
        answer.ok_or_else(|| "no command was processed".to_string())
    }
}
