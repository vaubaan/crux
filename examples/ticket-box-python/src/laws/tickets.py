from crux import law


# Written here, not imported from the domain: a law that reused the code it checks would
# change with it, and a defect there would go unnoticed.
def holds_seat(ticket):
    return ticket["status"] in ("pending", "confirmed", "refunding")


def tickets(world):
    return list(world.state["tickets"].values())


@law("no-overselling", "We never hold more seats than the venue has.")
def no_overselling(world):
    held = len([ticket for ticket in tickets(world) if holds_seat(ticket)])
    capacity = world.state["capacity"]
    return held <= capacity or f"{held} seats held for a capacity of {capacity}"


@law("charged-at-most-once", "A buyer is never charged twice for the same ticket.")
def charged_at_most_once(world):
    for ticket_id, count in world.clouds["payments"]["captures"].items():
        if count > 1:
            return f"ticket {ticket_id} was charged {count} times"
    return True


@law("unapproved-agents-cannot-refund", "An agent that no human approved never starts a refund.")
def unapproved_agents_cannot_refund(world):
    last = world.last
    if not last or last["action"] != "ticket.refund" or last["who"]["kind"] != "agent":
        return True
    who = last["who"]
    return who.get("approved") is True or last["denied"] or f'unapproved agent {who["id"]} was not denied'


@law("viewers-change-nothing", "A viewer can look but never changes anything.")
def viewers_change_nothing(world):
    last = world.last
    if not last:
        return True
    who = last["who"]
    is_viewer = who["kind"] == "user" and "viewer" in (who.get("roles") or [])
    return not is_viewer or not last["changed"] or f'viewer {who["id"]} changed the state with {last["action"]}'


@law(
    "answers-are-truthful",
    'What we answer is true: "sold out" only when full, "reserved" only with a ticket, "not refundable" only when it is not.',
)
def answers_are_truthful(world):
    last = world.last
    if not last or last["denied"]:
        return True
    state = world.state
    ticket = state["tickets"].get(str(last["input"].get("ticketId")))
    outcome = last["outcome"]
    if outcome == "sold_out" and len([t for t in tickets(world) if holds_seat(t)]) < state["capacity"]:
        return 'answered "sold out" with seats left'
    if outcome == "duplicate" and not ticket:
        return 'answered "duplicate" for a ticket that does not exist'
    if outcome == "reserved" and not ticket:
        return 'answered "reserved" without creating the ticket'
    if outcome == "not_refundable" and ticket and ticket["status"] == "confirmed":
        return "refused to refund a confirmed ticket"
    if outcome == "erased" and str(last["input"].get("buyerId")) not in state["forgottenBuyers"]:
        return 'answered "erased" without recording the request'
    return True


@law("tickets-are-kept", "A ticket, once created, is never lost, and a refunded ticket stays refunded.")
def tickets_are_kept(world):
    # A law on what may never change compares the state before the step with the state after.
    before = world.prev["tickets"] if world.prev else {}
    for ticket_id, ticket in before.items():
        after = world.state["tickets"].get(ticket_id)
        if after is None:
            return f'ticket {ticket_id} disappeared after {world.last["action"]}'
        if ticket["status"] == "refunded" and after["status"] != "refunded":
            return f'refunded ticket {ticket_id} became {after["status"]}'
    return True


@law(
    "nothing-left-hanging",
    "Once things calm down, no ticket is waiting on a payment and no request is waiting for an answer.",
    when="settled",
)
def nothing_left_hanging(world):
    for ticket in tickets(world):
        if ticket["status"] in ("pending", "refunding"):
            return f'ticket {ticket["id"]} is still {ticket["status"]}'
    waiting = list(world.state["outbox"])
    return len(waiting) == 0 or f"request {waiting[0]} never got an answer"


@law(
    "money-matches-tickets",
    "Once things calm down, we hold money exactly for confirmed tickets, and refunded tickets got their money back.",
    when="settled",
)
def money_matches_tickets(world):
    charges = world.clouds["payments"]["charges"]
    for ticket in tickets(world):
        charge = charges[ticket["id"]]["status"] if ticket["id"] in charges else "none"
        if ticket["status"] == "confirmed":
            ok = charge == "paid"
        elif ticket["status"] == "refunded":
            ok = charge == "refunded"
        else:
            ok = charge in ("none", "declined")
        if not ok:
            return f'ticket {ticket["id"]} is {ticket["status"]} but its charge is {charge}'
    return True


@law(
    "confirmed-buyers-are-told",
    "Once things calm down, every confirmed ticket with a known e-mail has received its confirmation.",
    when="settled",
)
def confirmed_buyers_are_told(world):
    sent = world.clouds["mailer"]["sent"]
    for ticket in tickets(world):
        told = any(mail["ticketId"] == ticket["id"] for mail in sent)
        if ticket["status"] in ("confirmed", "refunding", "refunded") and "buyerEmail" in ticket and not told:
            return f'ticket {ticket["id"]} was confirmed without an e-mail'
    return True


@law(
    "forgotten-means-forgotten",
    "After an erasure request, the buyer e-mail exists nowhere: not on tickets, not at the mailer.",
    when="settled",
)
def forgotten_means_forgotten(world):
    for buyer_id in world.state["forgottenBuyers"]:
        if any(t["buyerId"] == buyer_id and t.get("buyerEmail") for t in tickets(world)):
            return f"ticket still holds the e-mail of {buyer_id}"
        if any(mail["buyerId"] == buyer_id for mail in world.clouds["mailer"]["sent"]):
            return f"mailer still holds mail for {buyer_id}"
        queued = any(
            e["cloud"] == "mailer" and e["op"] == "send" and e["input"].get("buyerId") == buyer_id
            for e in world.state["outbox"].values()
        )
        if queued:
            return f"a mail for {buyer_id} is still queued"
    return True


laws = [
    no_overselling,
    charged_at_most_once,
    unapproved_agents_cannot_refund,
    viewers_change_nothing,
    answers_are_truthful,
    tickets_are_kept,
    nothing_left_hanging,
    money_matches_tickets,
    confirmed_buyers_are_told,
    forgotten_means_forgotten,
]
