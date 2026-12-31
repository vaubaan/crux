use crux::{Cloud, Level};
use serde::{Deserialize, Serialize};

pub fn mailer() -> Cloud {
    Cloud {
        name: "mailer",
        about: "Transactional e-mail",
        ops: vec!["send", "forget"],
        fields: vec![("ticketId", Level::Internal), ("template", Level::Public), ("buyerId", Level::Internal), ("buyerEmail", Level::Pii)],
    }
}

/// What the provider holds, as the simulation models it. Laws read this.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mail {
    pub key: String,
    pub ticket_id: String,
    pub buyer_id: String,
    pub template: String,
    pub buyer_email: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct MailerCloud {
    pub sent: Vec<Mail>,
}
