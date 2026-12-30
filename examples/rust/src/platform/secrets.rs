//! Sole authorized `std::env::var` boundary for ticket-box (enforced by ARCH-001 & ARCH-006).

use crux_rs::types::RuntimeEnv;

pub const DST_WEBHOOK_SECRET: &str = "whsec_ticket_box_dst_secret";

#[derive(Debug, Clone)]
pub struct ScopedTicketSecrets {
    pub payments_api_key: String,
    pub webhook_secret: String,
}

pub fn load_scoped_secrets(env: RuntimeEnv) -> ScopedTicketSecrets {
    if env == RuntimeEnv::Dst {
        return ScopedTicketSecrets {
            payments_api_key: "sk_test_dst_fake".to_string(),
            webhook_secret: DST_WEBHOOK_SECRET.to_string(),
        };
    }
    ScopedTicketSecrets {
        payments_api_key: std::env::var("PAYMENTS_API_KEY").unwrap_or_default(),
        webhook_secret: std::env::var("STRIPE_WEBHOOK_SECRET").unwrap_or_default(),
    }
}
