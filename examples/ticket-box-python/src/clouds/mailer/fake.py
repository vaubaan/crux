from crux import define_fake


def init():
    return {"sent": []}


def handle(cloud, request):
    data = request["input"]
    if request["op"] == "forget":
        return {"cloud": {"sent": [mail for mail in cloud["sent"] if mail["buyerId"] != data.get("buyerId")]}}
    if any(mail["key"] == request["key"] for mail in cloud["sent"]):
        return {"cloud": cloud}
    mail = {
        "key": request["key"],
        "ticketId": str(data["ticketId"]),
        "buyerId": str(data["buyerId"]),
        "template": str(data["template"]),
        "buyerEmail": str(data["buyerEmail"]),
    }
    return {"cloud": {"sent": cloud["sent"] + [mail]}}


mailer_fake = define_fake(init, handle)
