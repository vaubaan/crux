//! Schema-driven PII/secret redactor and sole stdout/stderr boundary (enforced by ARCH-002).

use std::collections::BTreeMap;

use crux_rs::types::DataClassification;

pub fn redact_payload(
    payload: &BTreeMap<String, String>,
    schema: &[(&str, DataClassification)],
) -> BTreeMap<String, String> {
    payload
        .iter()
        .map(|(k, v)| {
            let level = schema
                .iter()
                .find(|(name, _)| *name == k.as_str())
                .map(|(_, cls)| *cls)
                .unwrap_or(DataClassification::Pii);
            let safe = match level {
                DataClassification::Secret => "[REDACTED_SECRET]".to_string(),
                DataClassification::Pii => format!("[REDACTED_PII:{}ch]", v.len()),
                DataClassification::Public | DataClassification::Internal => v.clone(),
            };
            (k.clone(), safe)
        })
        .collect()
}

pub fn allowlisted_payload(
    payload: &BTreeMap<String, String>,
    schema: &[(&str, DataClassification)],
) -> BTreeMap<String, String> {
    payload
        .iter()
        .filter(|(k, _)| {
            matches!(
                schema
                    .iter()
                    .find(|(name, _)| *name == k.as_str())
                    .map(|(_, c)| *c),
                Some(DataClassification::Public | DataClassification::Internal)
            )
        })
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

pub fn emit_stdout(message: &str) {
    println!("{message}");
}

pub fn emit_stderr(message: &str) {
    eprintln!("{message}");
}
