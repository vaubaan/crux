from crux import define_cloud

# What we are allowed to ask the payment provider, and how sensitive each field is.
payments = define_cloud(
    name="payments",
    about="Card payments (charge, refund)",
    ops=["charge", "refund"],
    fields={"chargeId": "internal", "amountCents": "internal", "cardToken": "secret"},
)
