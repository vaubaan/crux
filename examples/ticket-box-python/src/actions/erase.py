from crux import action, effect, step

from domain.tickets import acknowledge, post


@action("buyer.erase", "Forget a buyer (GDPR erasure)")
def erase_buyer(office, input, ctx):
    """Right to be forgotten: drops the buyer's e-mail everywhere we keep it."""
    for ticket in office["tickets"].values():
        if ticket["buyerId"] == input["buyerId"]:
            ticket.pop("buyerEmail", None)
    # A mail still waiting to be retried would bring the address back: drop it too.
    for pending in list(office["outbox"].values()):
        if pending["cloud"] == "mailer" and pending["input"].get("buyerId") == input["buyerId"]:
            acknowledge(office, pending["key"])
    office["forgottenBuyers"] = [buyer for buyer in office["forgottenBuyers"] if buyer != input["buyerId"]] + [input["buyerId"]]
    forget = post(office, effect(
        cloud="mailer",
        op="forget",
        key=f'forget:{input["buyerId"]}',
        input={"buyerId": input["buyerId"]},
        reply="effect.done",
    ))
    return step(office, "erased", effects=[forget])
