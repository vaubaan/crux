//! Production runtime: the same kernel, real adapters.
//!
//!   one transaction:  read saved -> kernel.dispatch -> write state + pending effects + counter
//!   then, outside it: call the adapter of each pending effect
//!   one transaction:  dispatch the reply and remove the effect from the pending list
//!
//! A crash between two transactions loses nothing: the effect is still pending, and
//! `recover()` delivers it again. Delivery is therefore "at least once": adapters must
//! use `effect.key` to make a repeated call harmless.
//!
//! An effect without `reply` is fire-and-forget: it leaves the pending list once its
//! adapter has been called, even when the call failed, since no action would receive the
//! failure. The simulation loses such effects too. The runtime logs the loss as
//! `{ "event": "effect_lost", cloud, op, key, status }`, without the error text, which is not masked.
//!
//! A step that changes an outside part of the app (`App::outside`) is refused with
//! `outside_part_changed`, and nothing of it is saved.

use crate::kernel::{self, DispatchResult};
use crate::model::*;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Performs one effect against the real service.
/// `Err("timeout")` is reported as a timeout, any other error as a failure.
/// Adapters own their timeouts.
pub type Adapter = Box<dyn FnMut(&Effect) -> Result<Value, String>>;

/// Everything the runtime keeps for one state: a store saves it as a whole.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Saved {
    pub state: Value,
    /// Effects decided but not yet answered. They survive a crash.
    pub outbox: Vec<Effect>,
    /// Number of commands dispatched so far: `ctx.seq` continues from here in any process.
    pub seq: u64,
}

/// What a step decides, given what is saved: `Ok(Some(next))` to write, `Ok(None)` to leave as is.
pub type StoreStep<'a> = &'a mut dyn FnMut(Option<&Saved>) -> Result<Option<Saved>, String>;

/// One store holds one state: one tenant, one order, one document. For many states,
/// create one store per key, and one runtime per store.
pub trait Store {
    /// Reads what is saved, calls `step`, and writes what it returns. The read and the
    /// write must be atomic and exclusive: no other writer, in this process or another,
    /// may come in between (in SQL: one transaction that locks the row). `step` has no
    /// side effect outside its own captures, so a store may call it again after a conflict.
    fn transact(&mut self, step: StoreStep) -> Result<(), String>;
}

/// For tests and demos.
#[derive(Default)]
pub struct MemoryStore {
    pub saved: Option<Saved>,
}

impl Store for MemoryStore {
    fn transact(&mut self, step: StoreStep) -> Result<(), String> {
        if let Some(next) = step(self.saved.as_ref())? {
            self.saved = Some(next);
        }
        Ok(())
    }
}

/// What one action of the chain did.
#[derive(Clone, Debug, PartialEq)]
pub struct ReplyAnswer {
    pub action: String,
    pub outcome: String,
    pub output: Option<Value>,
}

/// What the caller gets back. `outcome` and `denied` are those of the command itself.
/// `output` is the last data handed back along the chain: by the command, or by a reply
/// action that received a provider's answer. `replies` lists every reply action that ran.
#[derive(Clone, Debug, PartialEq)]
pub struct Answer {
    pub outcome: String,
    pub denied: bool,
    pub output: Option<Value>,
    pub replies: Vec<ReplyAnswer>,
}

pub struct Runtime<S, T: Store> {
    app: App<S>,
    adapters: Vec<(&'static str, Adapter)>,
    pub store: T,
    log: Option<Box<dyn FnMut(&Value)>>,
    now: Box<dyn FnMut() -> u64>,
}

pub fn create_runtime<S, T: Store>(app: App<S>, adapters: Vec<(&'static str, Adapter)>, store: T, now: Box<dyn FnMut() -> u64>) -> Runtime<S, T> {
    Runtime { app, adapters, store, log: None, now }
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

    /// One transaction: removes an answered effect from the pending list, then dispatches.
    /// Gives `None` when the effect was no longer pending: another process answered it
    /// first, and its reply must not be applied twice.
    fn apply(&mut self, command: Option<&Command>, answered: Option<&str>) -> Result<Option<DispatchResult>, String> {
        let now = (self.now)();
        let app = &self.app;
        let mut done = None;
        self.store.transact(&mut |saved| {
            done = None;
            let (state, mut outbox, seq) = match saved {
                Some(saved) => (saved.state.clone(), saved.outbox.clone(), saved.seq),
                None => (serde_json::to_value((app.init)()).map_err(|error| error.to_string())?, Vec::new(), 0),
            };
            if let Some(key) = answered {
                let before = outbox.len();
                outbox.retain(|effect| effect.key != key);
                if outbox.len() == before {
                    return Ok(None);
                }
            }
            let Some(command) = command else {
                return Ok(Some(Saved { state, outbox, seq }));
            };
            let result = kernel::dispatch(app, state.clone(), command, Clock { now, seq: seq + 1 })?;
            if let Some(part) = kernel::changed_outside(app, &state, &result.state) {
                let owner = app.outside.iter().find(|(name, _)| *name == part).map(|(_, about)| *about).unwrap_or("");
                return Err(format!("CruxError: outside_part_changed: action \"{}\" changed \"{part}\", a part owned elsewhere ({owner}). Nothing was saved.", command.action));
            }
            for effect in &result.effects {
                if outbox.iter().all(|pending| pending.key != effect.key) {
                    outbox.push(effect.clone());
                }
            }
            let next = Saved { state: result.state.clone(), outbox, seq: seq + 1 };
            done = Some(result);
            Ok(Some(next))
        })?;
        if let (Some(result), Some(log)) = (&done, self.log.as_mut()) {
            result.logs.iter().for_each(|record| log(record));
        }
        Ok(done)
    }

    fn deliver(&mut self, first: Vec<Effect>) -> Result<Vec<ReplyAnswer>, String> {
        let mut ran = Vec::new();
        let mut batch = first;
        while !batch.is_empty() {
            let replies: Vec<(Effect, Value)> = batch.into_iter().map(|effect| { let reply = self.call(&effect); (effect, reply) }).collect();
            batch = Vec::new();
            for (effect, reply) in replies {
                let status = reply["status"].clone();
                let command = effect.reply.as_ref().map(|action| Command { action: action.clone(), input: Some(reply), who: Principal::new("system", "crux:reply"), tenant: None });
                let applied = self.apply(command.as_ref(), Some(&effect.key))?;
                if command.is_none() && status != "ok" {
                    if let Some(log) = self.log.as_mut() {
                        log(&json!({ "event": "effect_lost", "cloud": effect.cloud, "op": effect.op, "key": effect.key, "status": status }));
                    }
                }
                if let Some(result) = applied {
                    if let Some(command) = &command {
                        ran.push(ReplyAnswer { action: command.action.clone(), outcome: result.outcome.clone(), output: result.output.clone() });
                    }
                    batch.extend(result.effects);
                }
            }
        }
        Ok(ran)
    }

    /// Returns once the command and every effect and reply it triggered are processed.
    pub fn dispatch(&mut self, command: Command) -> Result<Answer, String> {
        let result = self.apply(Some(&command), None)?.ok_or_else(|| "no command was processed".to_string())?;
        let (outcome, denied, own) = (result.outcome.clone(), result.denied, result.output.clone());
        let replies = self.deliver(result.effects)?;
        let output = replies.iter().rev().find_map(|reply| reply.output.clone()).or(own);
        Ok(Answer { outcome, denied, output, replies })
    }

    /// A read: the same guard and the same action code, and nothing is written.
    /// Fails with `not_a_query` if the action changes the state or asks for an effect.
    pub fn query(&mut self, command: Command) -> Result<Answer, String> {
        let now = (self.now)();
        let app = &self.app;
        let mut done = None;
        self.store.transact(&mut |saved| {
            let (state, seq) = match saved {
                Some(saved) => (saved.state.clone(), saved.seq),
                None => (serde_json::to_value((app.init)()).map_err(|error| error.to_string())?, 0),
            };
            let result = kernel::dispatch(app, state.clone(), &command, Clock { now, seq: seq + 1 })?;
            if !result.effects.is_empty() || result.state != state {
                return Err(format!("CruxError: not_a_query: action \"{}\" changes the state or asks for an effect: use dispatch.", command.action));
            }
            done = Some(result);
            Ok(None)
        })?;
        let result = done.ok_or_else(|| "no command was processed".to_string())?;
        if let Some(log) = self.log.as_mut() {
            result.logs.iter().for_each(|record| log(record));
        }
        Ok(Answer { outcome: result.outcome, denied: result.denied, output: result.output, replies: Vec::new() })
    }

    /// Delivers the effects a previous process left pending, and says how many.
    /// Call it when a process starts, and on a schedule if processes are short-lived.
    pub fn recover(&mut self) -> Result<usize, String> {
        let mut pending = Vec::new();
        self.store.transact(&mut |saved| {
            pending = saved.map(|saved| saved.outbox.clone()).unwrap_or_default();
            Ok(None)
        })?;
        let count = pending.len();
        self.deliver(pending)?;
        Ok(count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    #[derive(Serialize, Deserialize)]
    struct Pay {
        status: String,
        seqs: Vec<u64>,
    }

    fn pay(mut state: Pay, _input: Value, ctx: &Ctx) -> Step<Pay> {
        state.status = "waiting".into();
        state.seqs.push(ctx.seq);
        Step::new(state, "started").effects(vec![Effect::new("bank", "pay", "p1", json!({ "amount": 5 })).reply("done")])
    }

    fn done(mut state: Pay, reply: Value, ctx: &Ctx) -> Step<Pay> {
        let status = reply["status"].as_str().unwrap_or("?").to_string();
        state.seqs.push(ctx.seq);
        state.status = status.clone();
        Step::new(state, &status).output(json!({ "receipt": reply["result"] }))
    }

    fn status(state: Pay, _input: Value, _ctx: &Ctx) -> Step<Pay> {
        let output = json!({ "status": state.status });
        Step::new(state, "read").output(output)
    }

    fn app() -> App<Pay> {
        App {
            name: "pay",
            tenant: "acme",
            init: || Pay { status: "new".into(), seqs: vec![] },
            actions: vec![Action { name: "pay", about: "pay", run: pay }, Action { name: "done", about: "done", run: done }, Action { name: "status", about: "status", run: status }],
            policy: |_, _, _| allow("ok"),
            personas: vec![],
            open: vec![],
            clouds: vec![Cloud { name: "bank", about: "bank", ops: vec!["pay"], fields: vec![("amount", Level::Internal)] }],
            fields: vec![("amount", Level::Internal)],
            laws: vec![],
            outside: vec![],
        }
    }

    fn command() -> Command {
        Command { action: "pay".into(), input: None, who: Principal::new("user", "o").tenant("acme").roles(&["owner"]), tenant: None }
    }

    /// A store shared between runtimes, whose n-th transaction can be made to fail.
    #[derive(Clone, Default)]
    struct Shared {
        inner: Rc<RefCell<MemoryStore>>,
        count: Rc<RefCell<u32>>,
        dies_at: u32,
    }

    impl Store for Shared {
        fn transact(&mut self, step: StoreStep) -> Result<(), String> {
            *self.count.borrow_mut() += 1;
            if *self.count.borrow() == self.dies_at {
                return Err("process died".into());
            }
            self.inner.borrow_mut().transact(step)
        }
    }

    fn bank(calls: &Rc<RefCell<Vec<String>>>) -> Vec<(&'static str, Adapter)> {
        let calls = calls.clone();
        vec![("bank", Box::new(move |effect: &Effect| { calls.borrow_mut().push(effect.key.clone()); Ok(json!("receipt")) }) as Adapter)]
    }

    #[test]
    fn reply_is_dispatched_and_the_counter_continues() {
        let (store, calls) = (Shared::default(), Rc::new(RefCell::new(Vec::new())));
        let answer = create_runtime(app(), bank(&calls), store.clone(), Box::new(|| 7)).dispatch(command()).unwrap();
        let receipt = Some(json!({ "receipt": "receipt" }));
        let replies = vec![ReplyAnswer { action: "done".into(), outcome: "ok".into(), output: receipt.clone() }];
        assert_eq!(answer, Answer { outcome: "started".into(), denied: false, output: receipt, replies });
        create_runtime(app(), bank(&calls), store.clone(), Box::new(|| 7)).dispatch(command()).unwrap();
        let saved = store.inner.borrow().saved.clone().unwrap();
        assert_eq!(saved.state["status"], "ok");
        assert_eq!(saved.state["seqs"], json!([1, 2, 3, 4]));
        assert!(saved.outbox.is_empty());
    }

    #[test]
    fn a_query_reads_under_the_same_guard_and_writes_nothing() {
        let store = Shared::default();
        let mut runtime = create_runtime(app(), vec![], store.clone(), Box::new(|| 7));
        let read = Command { action: "status".into(), ..command() };
        assert_eq!(runtime.query(read.clone()).unwrap(), Answer { outcome: "read".into(), denied: false, output: Some(json!({ "status": "new" })), replies: vec![] });
        assert!(store.inner.borrow().saved.is_none(), "nothing is written");
        let anonymous = Command { who: Principal::new("anonymous", "a"), ..read };
        assert!(runtime.query(anonymous).unwrap().denied);
        assert!(runtime.query(command()).unwrap_err().contains("not_a_query"));
    }

    #[derive(Serialize, Deserialize)]
    struct Sent {
        sent: u64,
    }

    fn notify(state: Sent, _input: Value, ctx: &Ctx) -> Step<Sent> {
        let effect = Effect::new("mail", "send", &format!("m{}", ctx.seq), json!({ "to": "a@b.c" }));
        Step::new(Sent { sent: state.sent + 1 }, "sent").effects(vec![effect])
    }

    #[test]
    fn a_fire_and_forget_effect_whose_adapter_fails_is_dropped_and_logged() {
        let app = || App {
            name: "notify",
            tenant: "acme",
            init: || Sent { sent: 0 },
            actions: vec![Action { name: "notify", about: "notify", run: notify }],
            policy: |_, _, _| allow("ok"),
            personas: vec![],
            open: vec![],
            clouds: vec![Cloud { name: "mail", about: "mail", ops: vec!["send"], fields: vec![("to", Level::Pii)] }],
            fields: vec![],
            laws: vec![],
            outside: vec![],
        };
        let cases: Vec<(Result<Value, String>, Option<&str>)> = vec![(Err("smtp down for a@b.c".into()), Some("error")), (Err("timeout".into()), Some("timeout")), (Ok(json!("queued")), None)];
        for (outcome, status) in cases {
            let logs = Rc::new(RefCell::new(Vec::new()));
            let sink = logs.clone();
            let store = Shared::default();
            let adapter: Adapter = Box::new(move |_: &Effect| outcome.clone());
            let mut runtime = create_runtime(app(), vec![("mail", adapter)], store.clone(), Box::new(|| 7)).with_log(Box::new(move |record: &Value| sink.borrow_mut().push(record.clone())));
            let answer = runtime.dispatch(Command { action: "notify".into(), ..command() }).unwrap();
            assert_eq!(answer, Answer { outcome: "sent".into(), denied: false, output: None, replies: vec![] });
            assert!(store.inner.borrow().saved.as_ref().unwrap().outbox.is_empty());
            let expected: Vec<Value> = status.map(|status| json!({ "event": "effect_lost", "cloud": "mail", "op": "send", "key": "m1", "status": status })).into_iter().collect();
            let lost: Vec<Value> = logs.borrow().iter().filter(|record| record["event"] == "effect_lost").cloned().collect();
            assert_eq!(lost, expected);
            assert!(!Value::Array(logs.borrow().clone()).to_string().contains("a@b.c"));
        }
    }

    #[test]
    fn a_step_that_changes_an_outside_part_is_refused_and_nothing_is_saved() {
        let store = Shared::default();
        let owned = || App { outside: vec![("status", "Owned by the billing flow.")], ..app() };
        let error = create_runtime(owned(), vec![], store.clone(), Box::new(|| 7)).dispatch(command()).unwrap_err();
        assert!(error.contains("outside_part_changed") && error.contains("\"status\""), "{error}");
        assert!(store.inner.borrow().saved.is_none(), "nothing is written");
        let read = Command { action: "status".into(), ..command() };
        assert_eq!(create_runtime(owned(), vec![], store.clone(), Box::new(|| 7)).dispatch(read).unwrap().outcome, "read");
    }

    #[test]
    fn a_pending_effect_survives_a_crash() {
        let (store, calls) = (Shared::default(), Rc::new(RefCell::new(Vec::new())));
        let dying = Shared { dies_at: 2, ..store.clone() };
        assert_eq!(create_runtime(app(), bank(&calls), dying, Box::new(|| 7)).dispatch(command()).unwrap_err(), "process died");
        assert_eq!(store.inner.borrow().saved.as_ref().unwrap().outbox.len(), 1);
        let mut restarted = create_runtime(app(), bank(&calls), Shared { inner: store.inner.clone(), ..Shared::default() }, Box::new(|| 7));
        assert_eq!(restarted.recover(), Ok(1));
        let saved = store.inner.borrow().saved.clone().unwrap();
        assert_eq!(saved.state["status"], "ok");
        assert!(saved.outbox.is_empty());
        assert_eq!(*calls.borrow(), vec!["p1".to_string(), "p1".to_string()]);
        assert_eq!(restarted.recover(), Ok(0));
    }
}
