"""Answers the verifier's questions about a simulation, one JSON request at a time.

The simulation engine lives in the verifier. It asks this side to dispatch a command
through the kernel, to evaluate laws, to run a fake cloud, and to list scenarios.
"""
from .kernel import dispatch, guard
from .model import Sim, World


def _world(raw) -> World:
    return World(
        state=raw["state"], clouds=raw["clouds"], logs=raw["logs"], now=raw["now"], last=raw.get("last"),
        prev=raw.get("prev"), history=raw.get("history", []),
    )


def describe(sim: Sim):
    app = sim.app
    return {
        "app": {
            "name": app.name,
            "tenant": app.tenant,
            "actions": [{"name": item.name, "about": item.about} for item in app.actions],
            "personas": dict(app.personas),
            "open": list(app.open),
            "clouds": [{"name": c.name, "about": c.about, "ops": list(c.ops), "fields": dict(c.fields)} for c in app.clouds],
            "fields": dict(app.fields),
            "laws": [{"id": item.id, "statement": item.statement, "when": item.when} for item in app.laws],
            "outside": dict(app.outside),
        },
        "environment": sim.environment is not None,
        "init": app.init(),
        "fakes": {cloud.name: sim.fakes[cloud.name].init() for cloud in app.clouds},
    }


def handle(sim: Sim, request):
    op = request["op"]
    app = sim.app
    if op == "dispatch":
        return dispatch(app, request["state"], request["command"], request["clock"])
    if op == "laws":
        world = _world(request["world"])
        out = []
        for item in app.laws:
            if item.when != request["when"]:
                continue
            try:
                verdict = item.check(world)
            except Exception as error:  # a crashing law is reported, not swallowed
                out.append([item.id, {"e": f"{type(error).__name__}: {error}"}])
                break
            out.append([item.id, True if verdict is True else str(verdict)])
            if verdict is not True:
                break
        return out
    if op == "fake":
        return sim.fakes[request["cloud"]].handle(request["state"], request["effect"])
    if op == "scenarios":
        return list(sim.scenarios(_world(request["world"])))
    if op == "settle":
        return list(sim.settle(_world(request["world"]))) if sim.settle else []
    if op == "environment":
        return list(sim.environment(_world(request["world"]))) if sim.environment else []
    if op == "guard":
        return guard(app, request["who"], request["action"], request["tenant"])
    if op == "describe":
        return describe(sim)
    raise ValueError(f"unknown request: {op}")
