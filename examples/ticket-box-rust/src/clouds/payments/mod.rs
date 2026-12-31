pub mod contract;
pub mod fake;

/// The real adapter is never part of the simulated build.
#[cfg(not(target_arch = "wasm32"))]
pub mod adapter;
