from crux import define_cloud

mailer = define_cloud(
    name="mailer",
    about="Transactional e-mail",
    ops=["send", "forget"],
    fields={"ticketId": "internal", "template": "public", "buyerId": "internal", "buyerEmail": "pii"},
)
