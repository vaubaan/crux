"""The data model: what an application is made of."""
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Optional, Sequence

LEVELS = ("public", "internal", "pii", "secret")


class CruxError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Ctx:
    """What an action knows about the call. Never read the wall clock: use `now`."""

    who: Mapping[str, Any]
    tenant: str
    now: int
    seq: int


@dataclass(frozen=True)
class World:
    """Everything a law or a scenario may look at."""

    state: Any
    clouds: Mapping[str, Any]
    logs: Sequence[Mapping[str, Any]]
    now: int
    last: Optional[Mapping[str, Any]] = None
    # The state before `last`: compare it with `state` for laws on what may never change. None before the first step.
    prev: Any = None
    # Every command dispatched so far in this run, oldest first, `last` included: replies, events and denied commands too.
    history: Sequence[Mapping[str, Any]] = ()


@dataclass(frozen=True)
class Action:
    name: str
    about: str
    run: Callable[[Any, Any, Ctx], Mapping[str, Any]]


@dataclass(frozen=True)
class Cloud:
    name: str
    about: str
    ops: Sequence[str]
    fields: Mapping[str, str]


@dataclass(frozen=True)
class Law:
    id: str
    statement: str
    when: str
    check: Callable[[World], Any]


@dataclass(frozen=True)
class App:
    name: str
    tenant: str
    init: Callable[[], Any]
    actions: Sequence[Action]
    policy: Callable[[Mapping[str, Any], str, str], Mapping[str, Any]]
    personas: Mapping[str, Mapping[str, Any]]
    clouds: Sequence[Cloud]
    laws: Sequence[Law]
    fields: Mapping[str, str] = field(default_factory=dict)
    open: Sequence[str] = ()
    # Top-level keys of the state another flow owns, each with one sentence saying who. No action
    # may change them; only the simulation's environment does. A part leaves this map the day
    # the app owns a copy of it.
    outside: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Fake:
    """An in-memory model of a provider. `handle(cloud, effect)` returns
    {"cloud": ..., "result": ..., "events": [...]}; add "error": "why" to answer as a
    provider that failed: the reply action then receives status "error"."""

    init: Callable[[], Any]
    handle: Callable[[Any, Mapping[str, Any]], Mapping[str, Any]]


@dataclass(frozen=True)
class Sim:
    app: App
    fakes: Mapping[str, Fake]
    scenarios: Callable[[World], Sequence[Mapping[str, Any]]]
    settle: Optional[Callable[[World], Sequence[Mapping[str, Any]]]] = None
    # How the parts owned elsewhere may change next: a list of {"label", "part", "value"}.
    environment: Optional[Callable[[World], Sequence[Mapping[str, Any]]]] = None


def action(name: str, about: str):
    """Decorator: `@action("ticket.reserve", "Reserve a seat")` over `run(state, input, ctx)`."""

    def wrap(run):
        return Action(name=name, about=about, run=run)

    return wrap


def law(id: str, statement: str, when: str = "always"):
    """Decorator over `check(world)`, which returns True or the reason it does not hold."""
    if when not in ("always", "settled"):
        raise CruxError("bad_law", f'Law "{id}": when must be "always" or "settled".')

    def wrap(check):
        return Law(id=id, statement=statement, when=when, check=check)

    return wrap


def define_cloud(name: str, about: str, ops: Sequence[str], fields: Mapping[str, str]) -> Cloud:
    for key, level in fields.items():
        if level not in LEVELS:
            raise CruxError("bad_cloud", f'Cloud "{name}": field "{key}" has unknown level "{level}".')
    return Cloud(name=name, about=about, ops=tuple(ops), fields=dict(fields))


def define_fake(init, handle) -> Fake:
    return Fake(init=init, handle=handle)


def define_app(**kwargs) -> App:
    app = App(**kwargs)
    names = set()
    for item in app.actions:
        if item.name in names:
            raise CruxError("bad_app", f'Duplicate action "{item.name}".')
        names.add(item.name)
    ids = set()
    for item in app.laws:
        if item.id.startswith("crux/"):
            raise CruxError("bad_app", f'Law id "{item.id}" uses the reserved "crux/" prefix.')
        if item.id in ids:
            raise CruxError("bad_app", f'Duplicate law "{item.id}".')
        ids.add(item.id)
    for name in app.open:
        if name not in names:
            raise CruxError("bad_app", f'Open action "{name}" is not declared.')
    for part, about in app.outside.items():
        if not isinstance(about, str) or not about.strip():
            raise CruxError("bad_app", f'Outside part "{part}" needs one sentence saying who owns it.')
    return app


def define_sim(app: App, fakes: Mapping[str, Fake], scenarios, settle=None, environment=None) -> Sim:
    for cloud in app.clouds:
        if cloud.name not in fakes:
            raise CruxError("bad_sim", f'Cloud "{cloud.name}" has no fake.')
    if environment is not None and not app.outside:
        raise CruxError("bad_sim", "The sim has an environment, but the app declares no outside part.")
    return Sim(app=app, fakes=dict(fakes), scenarios=scenarios, settle=settle, environment=environment)


def change(label: str, part: str, value):
    """A change of the outside world: the outside part `part` takes `value`."""
    return {"label": label, "part": part, "value": value}


def step(state, outcome: str, effects=(), log=(), output=None):
    """What an action returns."""
    result = {"state": state, "outcome": outcome, "effects": list(effects), "log": list(log)}
    if output is not None:
        result["output"] = output  # data handed back to the caller
    return result


def effect(cloud: str, op: str, key: str, input: Mapping[str, Any], reply: Optional[str] = None):
    """A request to the outside world, described as data."""
    out = {"cloud": cloud, "op": op, "key": key, "input": dict(input)}
    if reply is not None:
        out["reply"] = reply
    return out


def allow(reason: str):
    return {"allow": True, "reason": reason}


def deny(reason: str):
    return {"allow": False, "reason": reason}
