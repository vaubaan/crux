//! The crate on one page. Everything the simulation may load is declared here.

pub mod actions;
pub mod app;
pub mod clouds;
pub mod domain;
pub mod laws;
pub mod policy;
pub mod sim;

/// Production wiring and real adapters are never part of the simulated build.
#[cfg(not(target_arch = "wasm32"))]
pub mod surface;

crux::export!(crate::sim::sim);
