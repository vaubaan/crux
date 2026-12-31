"""The whole state of the box office. Plain JSON, nothing else.

    office = {"capacity", "priceCents", "tickets": {id: ticket}, "forgottenBuyers": [...], "outbox": {key: effect}}
    ticket = {"id", "buyerId", "buyerEmail" (removed on erasure), "status"}
    status = pending | confirmed | released | refunding | refunded
"""


def empty_box_office():
    return {"capacity": 2, "priceCents": 4500, "tickets": {}, "forgottenBuyers": [], "outbox": {}}


def holds_seat(ticket):
    """A ticket holds a seat while it is pending, confirmed, or being refunded."""
    return ticket["status"] == "pending" or ticket["status"] == "confirmed" or ticket["status"] == "refunding"


def seats_taken(office):
    return len([ticket for ticket in office["tickets"].values() if holds_seat(ticket)])


def post(office, request):
    """Remembers a request until its answer arrives, and returns it ready to be emitted."""
    office["outbox"][request["key"]] = request
    return request


def acknowledge(office, key):
    """The answer arrived: nothing left to retry for this key."""
    office["outbox"].pop(key, None)


def ticket_id_of(key):
    """ "charge:t1" -> "t1" """
    return key[key.index(":") + 1:]
