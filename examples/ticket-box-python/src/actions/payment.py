from crux import action, effect, step

from domain.tickets import acknowledge, post, ticket_id_of


def confirmation_mail(office, ticket):
    if not ticket.get("buyerEmail"):
        return []
    mail = post(office, effect(
        cloud="mailer",
        op="send",
        key=f'mail:confirmed:{ticket["id"]}',
        input={"ticketId": ticket["id"], "buyerId": ticket["buyerId"], "template": "confirmed", "buyerEmail": ticket["buyerEmail"]},
        reply="effect.done",
    ))
    return [mail]


@action("payment.result", "Apply the payment provider answer for a charge or a refund")
def payment_result(office, reply, ctx):
    """Applies what the payment provider answered for a charge or a refund."""
    if reply["status"] != "ok":
        return step(office, "will_retry")
    acknowledge(office, reply["key"])
    ticket = office["tickets"].get(ticket_id_of(reply["key"]))
    if not ticket:
        return step(office, "unknown_ticket")
    status = reply["result"]["status"]

    if reply["key"].startswith("charge:") and ticket["status"] == "pending":
        if status == "paid":
            ticket["status"] = "confirmed"
            return step(office, "confirmed", effects=confirmation_mail(office, ticket))
        ticket["status"] = "released"
        return step(office, "released")
    if reply["key"].startswith("refund:") and ticket["status"] == "refunding" and status == "refunded":
        ticket["status"] = "refunded"
        return step(office, "refunded")
    return step(office, "ignored")


@action("ticket.refund", "Refund a confirmed ticket")
def refund(office, input, ctx):
    """Starts a refund. The ticket is refunded only when the provider confirms."""
    ticket = office["tickets"].get(input["ticketId"])
    if not ticket or ticket["status"] != "confirmed":
        return step(office, "not_refundable")
    ticket["status"] = "refunding"
    request = post(office, effect(
        cloud="payments",
        op="refund",
        key=f'refund:{ticket["id"]}',
        input={"chargeId": ticket["id"]},
        reply="payment.result",
    ))
    return step(
        office,
        "refund_started",
        effects=[request],
        log=[{"event": "refund_started", "ticketId": ticket["id"]}],
    )


@action("effect.done", "Stop retrying a request once it has been answered")
def effect_done(office, reply, ctx):
    """A request that needs no follow-up was answered: stop retrying it."""
    if reply["status"] != "ok":
        return step(office, "will_retry")
    acknowledge(office, reply["key"])
    return step(office, "acknowledged")


@action("system.reconcile", "Retry every request that has no answer yet")
def reconcile(office, input, ctx):
    """Background job: sends again every request that has no answer yet. Keys make this safe."""
    return step(office, "reconciled", effects=list(office["outbox"].values()))
