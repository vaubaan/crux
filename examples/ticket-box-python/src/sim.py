from crux import define_sim

from app import app
from clouds.mailer.fake import mailer_fake
from clouds.payments.fake import payments_fake
from policy import personas

buyers = [
    {"ticketId": "t1", "buyerId": "b1", "buyerEmail": "alice@example.com", "cardToken": "tok_visa_1"},
    {"ticketId": "t2", "buyerId": "b2", "buyerEmail": "bob@example.com", "cardToken": "tok_visa_2"},
    {"ticketId": "t3", "buyerId": "b3", "buyerEmail": "carol@example.com", "cardToken": "tok_declined"},
    {"ticketId": "t4", "buyerId": "b1", "buyerEmail": "alice@example.com", "cardToken": "tok_visa_1"},
]
outsider = {"kind": "user", "id": "mallory", "tenant": "rival", "roles": ["owner"]}


def scenarios(world):
    """Three more buyers than seats, staff, bots, a viewer and an outsider: everything that can be tried."""
    out = []
    for buyer in buyers:
        for who in [personas["owner"], personas["seller"], personas["approvedBot"], personas["viewer"], outsider]:
            out.append({"label": f'reserve {buyer["ticketId"]}', "action": "ticket.reserve", "input": buyer, "as": who})
    for ticket_id in world.state["tickets"]:
        for who in [personas["owner"], personas["approvedBot"], personas["unapprovedBot"], personas["seller"]]:
            out.append({"label": f"refund {ticket_id}", "action": "ticket.refund", "input": {"ticketId": ticket_id}, "as": who})
    for buyer_id in ["b1", "b2"]:
        out.append({"label": f"erase {buyer_id}", "action": "buyer.erase", "input": {"buyerId": buyer_id}, "as": personas["owner"]})
        out.append({"label": f"erase {buyer_id}", "action": "buyer.erase", "input": {"buyerId": buyer_id}, "as": personas["viewer"]})
    out.append({"action": "system.reconcile", "as": personas["system"]})
    return out


def settle(world):
    return [{"action": "system.reconcile", "as": personas["system"]}]


sim = define_sim(app, fakes={"payments": payments_fake, "mailer": mailer_fake}, scenarios=scenarios, settle=settle)
