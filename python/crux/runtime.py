"""Production runtime: the same kernel, real adapters.

    load state -> kernel.dispatch -> save state + outbox -> run effects -> dispatch replies

Commands are processed one at a time, so the state has a single writer. An adapter is a
callable `adapter(effect) -> result`; raising means "failed", `TimeoutError` means "timeout".
"""
import threading
import time

from .kernel import dispatch

_REPLY_PRINCIPAL = {"kind": "system", "id": "crux:reply"}


class MemoryStore:
    """For tests and demos. A real store must save state and outbox atomically."""

    def __init__(self):
        self.state = None
        self.outbox = []

    def load(self):
        return self.state

    def save(self, state, outbox):
        self.state = state
        self.outbox = list(outbox)


class Runtime:
    def __init__(self, app, adapters, store, log=None, now=None):
        self._app = app
        self._adapters = adapters
        self._store = store
        self._log = log
        self._now = now or (lambda: int(time.time() * 1000))
        self._seq = 0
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

    def dispatch(self, command):
        """Returns once the command and every effect and reply it triggered are processed."""
        with self._lock:
            queue = [command]
            answer = None
            while queue:
                current = queue.pop(0)
                state = self._store.load()
                if state is None:
                    state = self._app.init()
                self._seq += 1
                result = dispatch(self._app, state, current, {"now": self._now(), "seq": self._seq})
                self._store.save(result["state"], result["effects"])
                if self._log:
                    for record in result["logs"]:
                        self._log(record)
                if answer is None:
                    answer = {"outcome": result["outcome"], "denied": result["denied"]}
                for item in result["effects"]:
                    reply = self._call(item)
                    if item.get("reply"):
                        queue.append({"action": item["reply"], "input": reply, "who": _REPLY_PRINCIPAL})
                if result["effects"]:
                    self._store.save(result["state"], [])
            return answer


def create_runtime(app, adapters, store=None, log=None, now=None) -> Runtime:
    return Runtime(app, adapters, store or MemoryStore(), log=log, now=now)
