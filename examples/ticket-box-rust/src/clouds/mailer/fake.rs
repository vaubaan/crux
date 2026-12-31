use super::contract::{Mail, MailerCloud};
use crux::{Effect, Fake, FakeReply, Value};

pub fn mailer_fake() -> Fake {
    Fake::new(MailerCloud::default, handle)
}

fn handle(mut cloud: MailerCloud, effect: &Effect) -> FakeReply<MailerCloud> {
    let text = |name: &str| effect.input.get(name).and_then(Value::as_str).unwrap_or("").to_string();
    if effect.op == "forget" {
        let buyer_id = text("buyerId");
        cloud.sent.retain(|mail| mail.buyer_id != buyer_id);
        return FakeReply::new(cloud);
    }
    if cloud.sent.iter().any(|mail| mail.key == effect.key) {
        return FakeReply::new(cloud);
    }
    cloud.sent.push(Mail { key: effect.key.clone(), ticket_id: text("ticketId"), buyer_id: text("buyerId"), template: text("template"), buyer_email: text("buyerEmail") });
    FakeReply::new(cloud)
}
