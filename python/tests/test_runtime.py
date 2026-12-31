"""Runtime tests. Run: python3 -m unittest discover -s python/tests  (from the repository root)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from crux import CruxError, MemoryStore, action, allow, create_runtime, define_app, define_cloud, step  # noqa: E402

OWNER = {"kind": "user", "id": "o", "tenant": "acme", "roles": ["owner"]}


@action("pay", "pay")
def pay(state, input, ctx):
    effect = {"cloud": "bank", "op": "pay", "key": "p1", "input": {"amount": 5}, "reply": "done"}
    return step({"status": "waiting", "seqs": state["seqs"] + [ctx.seq]}, "started", effects=[effect])


@action("done", "done")
def done(state, reply, ctx):
    return step({"status": reply["status"], "seqs": state["seqs"] + [ctx.seq]}, reply["status"], output={"receipt": reply["result"]})


@action("status", "status")
def status(state, input, ctx):
    return step(state, "read", output={"status": state["status"]})


APP = define_app(
    name="pay", tenant="acme", init=lambda: {"status": "new", "seqs": []}, actions=[pay, done, status],
    policy=lambda who, name, tenant: allow("ok"), personas={"owner": OWNER},
    clouds=[define_cloud(name="bank", about="bank", ops=["pay"], fields={"amount": "internal"})],
    fields={"amount": "internal"}, laws=[],
)


class Dying:
    """A store whose second transaction fails: the process dies before the answer is saved."""

    def __init__(self, store):
        self.store, self.count = store, 0

    def transact(self, step):
        self.count += 1
        if self.count == 2:
            raise RuntimeError("process died")
        return self.store.transact(step)


class RuntimeTest(unittest.TestCase):
    def test_reply_is_dispatched_and_the_counter_continues(self):
        store = MemoryStore()
        adapters = {"bank": lambda effect: "receipt"}
        answer = create_runtime(APP, adapters, store).dispatch({"action": "pay", "who": OWNER})
        receipt = {"receipt": "receipt"}
        self.assertEqual(answer, {"outcome": "started", "denied": False, "output": receipt, "replies": [{"action": "done", "outcome": "ok", "output": receipt}]})
        self.assertEqual(store.state["status"], "ok")
        self.assertEqual(store.outbox, [])
        create_runtime(APP, adapters, store).dispatch({"action": "pay", "who": OWNER})
        self.assertEqual(store.state["seqs"], [1, 2, 3, 4])

    def test_a_pending_effect_survives_a_crash(self):
        store, calls = MemoryStore(), []
        adapters = {"bank": lambda effect: calls.append(effect["key"]) or "receipt"}
        with self.assertRaises(RuntimeError):
            create_runtime(APP, adapters, Dying(store)).dispatch({"action": "pay", "who": OWNER})
        self.assertEqual([item["key"] for item in store.outbox], ["p1"])
        restarted = create_runtime(APP, adapters, store)
        self.assertEqual(restarted.recover(), 1)
        self.assertEqual(store.state["status"], "ok")
        self.assertEqual(store.outbox, [])
        self.assertEqual(calls, ["p1", "p1"])
        self.assertEqual(restarted.recover(), 0)

    def test_a_query_reads_under_the_same_guard_and_writes_nothing(self):
        store = MemoryStore()
        runtime = create_runtime(APP, {}, store)
        self.assertEqual(runtime.query({"action": "status", "who": OWNER}), {"outcome": "read", "denied": False, "output": {"status": "new"}})
        self.assertIsNone(store.saved)
        self.assertTrue(runtime.query({"action": "status", "who": {"kind": "anonymous", "id": "a"}})["denied"])
        with self.assertRaises(CruxError):
            runtime.query({"action": "pay", "who": OWNER})

    def test_failures_and_timeouts_are_replies(self):
        def down(effect):
            raise ValueError("down")

        def slow(effect):
            raise TimeoutError()

        for adapter, status in ((down, "error"), (slow, "timeout")):
            store = MemoryStore()
            create_runtime(APP, {"bank": adapter}, store).dispatch({"action": "pay", "who": OWNER})
            self.assertEqual(store.state["status"], status)


if __name__ == "__main__":
    unittest.main()
