//! Crux for Rust.
//!
//! An application is a set of actions over a serializable state. Every action goes
//! through the same kernel in simulation and in production: guard, run, vet, mask.
//!
//! The verifier builds the application to WebAssembly and drives it from outside, so
//! simulated code has no clock, no randomness, no files and no network by construction.

pub mod cx;
pub mod host;
pub mod kernel;
pub mod model;
pub mod runtime;

pub use kernel::{dispatch, guard, mask, policy_matrix, DispatchResult};
pub use model::*;
pub use runtime::{create_runtime, Adapter, Answer, MemoryStore, ReplyAnswer, Runtime, Saved, Store, StoreStep};
pub use serde_json::{json, Map, Value};

/// Exposes the simulations to the verifier. Put `crux::export!(crate::sim::sim);` in `lib.rs`,
/// or one path per app when the project has several: `crux::export!(crate::a::sim, crate::b::sim);`.
/// The verifier chooses the one named in `crux.config.json` before anything else.
#[macro_export]
macro_rules! export {
    ($($make:path),+ $(,)?) => {
        #[cfg(target_arch = "wasm32")]
        mod __crux_export {
            thread_local! {
                static HOSTS: Vec<Box<dyn $crate::host::Host>> = vec![$(Box::new($make()) as Box<dyn $crate::host::Host>),+];
                static SELECTED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
            }
            #[no_mangle]
            pub extern "C" fn crux_alloc(len: usize) -> *mut u8 {
                $crate::host::alloc(len)
            }
            #[no_mangle]
            pub extern "C" fn crux_select(ptr: *mut u8, len: usize) -> u64 {
                HOSTS.with(|hosts| SELECTED.with(|selected| $crate::host::select(hosts, selected, ptr, len)))
            }
            #[no_mangle]
            pub extern "C" fn crux_call(ptr: *mut u8, len: usize) -> u64 {
                HOSTS.with(|hosts| $crate::host::call(hosts[SELECTED.with(|selected| selected.get())].as_ref(), ptr, len))
            }
            #[no_mangle]
            pub extern "C" fn crux_mutant(id: i32) {
                $crate::cx::activate(id)
            }
            #[no_mangle]
            pub extern "C" fn crux_hits() -> u64 {
                $crate::cx::hits()
            }
            #[no_mangle]
            pub extern "C" fn crux_panic() -> u64 {
                $crate::host::panic_message()
            }
        }
    };
}
