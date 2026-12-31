//! Production wiring ("edge" zone): the same app, real adapters, a real store.

use crate::app::{app, State};
use crux::{create_runtime, Adapter, MemoryStore, Runtime};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn start(payments: Adapter, mailer: Adapter) -> Runtime<State, MemoryStore> {
    let now = || SystemTime::now().duration_since(UNIX_EPOCH).map(|elapsed| elapsed.as_millis() as u64).unwrap_or(0);
    // Replace MemoryStore with a transactional store.
    create_runtime(app(), vec![("payments", payments), ("mailer", mailer)], MemoryStore::default(), Box::new(now))
        .with_log(Box::new(|record| println!("{record}")))
}
