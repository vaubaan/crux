from crux import action, effect, step

from domain.tickets import acknowledge, post, seats_taken


@action("ticket.reserve", "Reserve a seat and start the payment")
def reserve(office, input, ctx):
    """Holds a seat and asks the payment provider to charge the buyer."""
    if input["ticketId"] in office["tickets"]:
        return step(office, "duplicate")
    if seats_taken(office) >= office["capacity"]:
        return step(office, "sold_out")
    office["tickets"][input["ticketId"]] = {
        "id": input["ticketId"],
        "buyerId": input["buyerId"],
        "buyerEmail": input["buyerEmail"],
        "status": "pending",
    }
    # Buying again is a new relationship: an earlier erasure no longer applies, and an
    # erasure request still being retried must not wipe the mail we are about to send.
    office["forgottenBuyers"] = [buyer for buyer in office["forgottenBuyers"] if buyer != input["buyerId"]]
    acknowledge(office, f'forget:{input["buyerId"]}')
    charge = post(office, effect(
        cloud="payments",
        op="charge",
        key=f'charge:{input["ticketId"]}',
        input={"chargeId": input["ticketId"], "amountCents": office["priceCents"], "cardToken": input["cardToken"]},
        reply="payment.result",
    ))
    return step(
        office,
        "reserved",
        effects=[charge],
        log=[{"event": "ticket_reserved", "ticketId": input["ticketId"], "buyerEmail": input["buyerEmail"]}],
    )
