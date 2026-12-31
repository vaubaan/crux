from crux import define_fake


def init():
    # captures: how many times money actually moved, per charge. Must never exceed 1.
    return {"charges": {}, "captures": {}}


def handle(cloud, request):
    """In-memory payment provider. Idempotent on chargeId, like the real one."""
    charges, captures = dict(cloud["charges"]), dict(cloud["captures"])
    charge_id = str(request["input"]["chargeId"])
    existing = charges.get(charge_id)
    if request["op"] == "charge" and not existing:
        declined = request["input"].get("cardToken") == "tok_declined"
        charges[charge_id] = {"status": "declined" if declined else "paid", "amountCents": request["input"]["amountCents"]}
        if not declined:
            captures[charge_id] = captures.get(charge_id, 0) + 1
    if request["op"] == "refund" and existing and existing["status"] == "paid":
        charges[charge_id] = {**existing, "status": "refunded"}
    status = charges[charge_id]["status"] if charge_id in charges else "missing"
    return {"cloud": {"charges": charges, "captures": captures}, "result": {"status": status}}


payments_fake = define_fake(init, handle)
