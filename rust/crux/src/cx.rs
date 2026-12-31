//! The runtime half of the verifier's instrumentation: which statements ran, which
//! mutant is switched on, and a loop budget so a mutant cannot hang a run.
//! Application code never calls this module; the verifier inserts the calls.

use std::sync::atomic::{AtomicI32, AtomicI64, Ordering};

static ACTIVE: AtomicI32 = AtomicI32::new(-1);
static BUDGET: AtomicI64 = AtomicI64::new(LOOP_BUDGET);
static mut HITS: Vec<u8> = Vec::new();

pub const LOOP_BUDGET: i64 = 200_000;

#[inline]
pub fn m(id: i32) -> bool {
    ACTIVE.load(Ordering::Relaxed) == id
}

/// Guard: forced to true by mutant `id`, to false by mutant `id + 1`.
#[inline]
pub fn g(id: i32, condition: bool) -> bool {
    let active = ACTIVE.load(Ordering::Relaxed);
    if active == id {
        true
    } else if active == id + 1 {
        false
    } else {
        condition
    }
}

#[inline]
pub fn c(id: usize) {
    // Single-threaded by construction (WebAssembly without threads).
    #[allow(static_mut_refs)]
    unsafe {
        if HITS.len() <= id {
            HITS.resize(id + 1, 0);
        }
        HITS[id] = 1;
    }
}

#[inline]
pub fn k() {
    if BUDGET.fetch_sub(1, Ordering::Relaxed) <= 0 {
        panic!("crux: loop budget exhausted");
    }
}

pub fn reset_budget() {
    BUDGET.store(LOOP_BUDGET, Ordering::Relaxed);
}

pub fn activate(id: i32) {
    ACTIVE.store(id, Ordering::Relaxed);
}

/// Pointer and length of the hit flags, packed for the host.
pub fn hits() -> u64 {
    #[allow(static_mut_refs)]
    unsafe {
        ((HITS.as_ptr() as u64) << 32) | HITS.len() as u64
    }
}
