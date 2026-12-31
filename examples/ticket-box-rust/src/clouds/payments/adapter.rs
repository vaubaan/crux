//! Real payment adapter. This file is in the "edge" zone: it is never part of the
//! simulated build and a change here always gets a review.

use crux::{Adapter, Value};

/// `post(url, headers, body)` is your HTTP client of choice; it returns the response body.
pub fn payments_adapter(base_url: String, api_key: String, mut post: impl FnMut(&str, &[(&str, String)], String) -> Result<String, String> + 'static) -> Adapter {
    Box::new(move |effect| {
        let headers = [
            ("authorization", format!("Bearer {api_key}")),
            ("content-type", "application/json".to_string()),
            ("idempotency-key", effect.key.clone()),
        ];
        let body = Value::Object(effect.input.clone()).to_string();
        let response = post(&format!("{base_url}/{}", effect.op), &headers, body)?;
        serde_json::from_str(&response).map_err(|error| error.to_string())
    })
}
