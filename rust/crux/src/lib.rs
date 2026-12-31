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

/// Exposes a simulation to the verifier. Put `crux::export!(crate::sim::sim);` in `lib.rs`.
#[macro_export]
macro_rules! export {
    ($make:path) => {
        #[cfg(target_arch = "wasm32")]
        mod __crux_export {
            thread_local! {
                static HOST: Box<dyn $crate::host::Host> = Box::new($make());
            }
            #[no_mangle]
            pub extern "C" fn crux_alloc(len: usize) -> *mut u8 {
                $crate::host::alloc(len)
            }
            #[no_mangle]
            pub extern "C" fn crux_call(ptr: *mut u8, len: usize) -> u64 {
                HOST.with(|host| $crate::host::call(host.as_ref(), ptr, len))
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
