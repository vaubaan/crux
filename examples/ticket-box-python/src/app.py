"""The whole application on one page: what exists, who may do what, what must always hold."""
from crux import define_app

from actions.erase import erase_buyer
from actions.payment import effect_done, payment_result, reconcile, refund
from actions.reserve import reserve
from clouds.mailer.contract import mailer
from clouds.payments.contract import payments
from domain.tickets import empty_box_office
from laws.tickets import laws
from policy import personas, policy

app = define_app(
    name="ticket-box",
    tenant="acme",
    init=empty_box_office,
    actions=[reserve, refund, erase_buyer, payment_result, effect_done, reconcile],
    policy=policy,
    personas=personas,
    clouds=[payments, mailer],
    fields={"event": "public", "ticketId": "internal", "buyerId": "internal", "buyerEmail": "pii", "cardToken": "secret"},
    laws=laws,
)
