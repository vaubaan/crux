"""Production runtime: the same kernel, real adapters.

    one transaction:  read saved -> kernel.dispatch -> write state + pending effects + counter
    then, outside it: call the adapter of each pending effect
    one transaction:  dispatch the reply and remove the effect from the pending list

A crash between two transactions loses nothing: the effect is still pending, and
`recover()` delivers it again. Delivery is therefore "at least once": adapters must use
`effect["key"]` to make a repeated call harmless.

An effect without "reply" is fire-and-forget: it leaves the pending list once its
adapter has been called, even when the call failed, since no action would receive the
failure. The simulation loses such effects too. The runtime logs the loss as
{"event": "effect_lost", "cloud", "op", "key", "status"}, without the error text, which is not masked.

A step that changes an outside part of the app (`App.outside`) is refused with
`CruxError("outside_part_changed")`, and nothing of it is saved.

An adapter is a callable `adapter(effect) -> result`; raising means "failed",
`TimeoutError` means "timeout". Adapters own their timeouts.

What a store saves is one dict: {"state": ..., "outbox": [effects], "seq": int}.
"""
import threading
import time

from .kernel import changed_outside, dispatch
from .model import CruxError

_REPLY_PRINCIPAL = {"kind": "system", "id": "crux:reply"}


def _answer(result):
    answer = {"outcome": result["outcome"], "denied": result["denied"]}
    if "output" in result:
        answer["output"] = result["output"]
    return answer


class MemoryStore:
    """For tests and demos.

    One store holds one state: one tenant, one order, one document. For many states,
    create one store per key, and one runtime per store.

    A real store implements `transact(step)`: read what is saved, call
    `step(saved) -> (save, value)`, write `save` unless it is None, return `value`.
    The read and the write must be atomic and exclusive (in SQL: one transaction that
    locks the row). `step` has no side effect and may be called again after a conflict.
    """

    def __init__(self):
        self.saved = None

    def transact(self, step):
        save, value = step(self.saved)
        if save is not None:
            self.saved = save
        return value

    @property
    def state(self):
        return self.saved["state"] if self.saved else None

    @property
    def outbox(self):
        return list(self.saved["outbox"]) if self.saved else []

    @property
    def seq(self):
        return self.saved["seq"] if self.saved else 0


class Runtime:
    def __init__(self, app, adapters, store, log=None, now=None):
        self._app = app
        self._adapters = adapters
        self._store = store
        self._log = log
        self._now = now or (lambda: int(time.time() * 1000))
        self._lock = threading.Lock()

    def _call(self, item):
        adapter = self._adapters.get(item["cloud"])
        if adapter is None:
            return {"key": item["key"], "status": "error", "result": f'no adapter for {item["cloud"]}'}
        try:
            return {"key": item["key"], "status": "ok", "result": adapter(item)}
        except TimeoutError:
            return {"key": item["key"], "status": "timeout", "result": None}
        except Exception as error:  # an adapter failure is data for the reply action
            return {"key": item["key"], "status": "error", "result": str(error)}

    def _apply(self, command, answered=None):
        """One transaction: removes an answered effect from the pending list, then dispatches.

        Returns None when the effect was no longer pending: another process answered it
        first, and its reply must not be applied twice.
        """
        def step(saved):
            before = saved or {"state": self._app.init(), "outbox": [], "seq": 0}
            outbox = [item for item in before["outbox"] if item["key"] != answered]
            if answered is not None and len(outbox) == len(before["outbox"]):
                return None, None
            if command is None:
                return {**before, "outbox": outbox}, None
            seq = before["seq"] + 1
            result = dispatch(self._app, before["state"], command, {"now": self._now(), "seq": seq})
            part = changed_outside(self._app, before["state"], result["state"])
            if part is not None:
                raise CruxError(
                    "outside_part_changed",
                    f'Action "{command["action"]}" changed "{part}", a part owned elsewhere ({self._app.outside[part]}). Nothing was saved.',
                )
            pending = {item["key"] for item in outbox}
            added = [item for item in result["effects"] if item["key"] not in pending]
            return {"state": result["state"], "outbox": outbox + added, "seq": seq}, result

        result = self._store.transact(step)
        if result and self._log:
            for record in result["logs"]:
                self._log(record)
        return result

    def _deliver(self, batch):
        ran = []
        while batch:
            replies = [(item, self._call(item)) for item in batch]
            batch = []
            for item, reply in replies:
                command = {"action": item["reply"], "input": reply, "who": _REPLY_PRINCIPAL} if item.get("reply") else None
                result = self._apply(command, answered=item["key"])
                if command is None and reply["status"] != "ok" and self._log:
                    self._log({"event": "effect_lost", "cloud": item["cloud"], "op": item["op"], "key": item["key"], "status": reply["status"]})
                if result:
                    batch.extend(result["effects"])
                    ran.append({"action": command["action"], **_answer(result)})
        for reply in ran:
            reply.pop("denied", None)
        return ran

    def dispatch(self, command):
        """Returns once the command and every effect and reply it triggered are processed."""
        with self._lock:
            result = self._apply(command)
            replies = self._deliver(result["effects"])
            answer = _answer(result)
            if replies:
                answer["replies"] = replies
                outputs = [reply["output"] for reply in replies if "output" in reply]
                if outputs:
                    answer["output"] = outputs[-1]
            return answer

    def query(self, command):
        """A read: the same guard and the same action code, and nothing is written.

        Raises `CruxError("not_a_query")` if the action changes the state or asks for an effect.
        """
        def step(saved):
            before = saved or {"state": self._app.init(), "outbox": [], "seq": 0}
            result = dispatch(self._app, before["state"], command, {"now": self._now(), "seq": before["seq"] + 1})
            if result["effects"] or result["state"] != before["state"]:
                raise CruxError("not_a_query", f'Action "{command["action"]}" changes the state or asks for an effect: use dispatch.')
            return None, result

        with self._lock:
            result = self._store.transact(step)
            if self._log:
                for record in result["logs"]:
                    self._log(record)
            return _answer(result)

    def recover(self):
        """Delivers the effects a previous process left pending. Returns how many.

        Call it when a process starts, and on a schedule if processes are short-lived.
        """
        with self._lock:
            pending = self._store.transact(lambda saved: (None, list(saved["outbox"]) if saved else []))
            self._deliver(pending)
            return len(pending)


def create_runtime(app, adapters, store=None, log=None, now=None) -> Runtime:
    return Runtime(app, adapters, store or MemoryStore(), log=log, now=now)
