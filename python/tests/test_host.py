"""Host tests. Run: python3 -m unittest discover -s python/tests  (from the repository root)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from types import SimpleNamespace  # noqa: E402

from crux import define_fake  # noqa: E402
from crux.host import _world, handle  # noqa: E402


def _step(action):
    return {"action": action, "input": {}, "who": {"kind": "user", "id": "u"}, "tenant": "t", "outcome": "ok", "denied": False, "changed": True}


class HostTest(unittest.TestCase):
    def test_a_world_carries_the_previous_state_and_the_history(self):
        raw = {"state": {"n": 2}, "clouds": {}, "logs": [], "now": 2, "last": _step("add"), "prev": {"n": 1}, "history": [_step("open"), _step("add")]}
        world = _world(raw)
        self.assertEqual(world.prev, {"n": 1})
        self.assertEqual([entry["action"] for entry in world.history], ["open", "add"])
        first = _world({"state": {"n": 0}, "clouds": {}, "logs": [], "now": 0})
        self.assertIsNone(first.prev)
        self.assertEqual(list(first.history), [])

    def test_a_fake_can_answer_as_a_provider_that_failed(self):
        fake = define_fake(init=lambda: {"calls": 0}, handle=lambda cloud, effect: {"cloud": {"calls": cloud["calls"] + 1}, "error": "bank is down"})
        sim = SimpleNamespace(app=None, fakes={"bank": fake})
        effect = {"cloud": "bank", "op": "pay", "key": "k", "input": {}}
        out = handle(sim, {"op": "fake", "cloud": "bank", "state": {"calls": 0}, "effect": effect})
        self.assertEqual(out["error"], "bank is down")
        self.assertEqual(out["cloud"], {"calls": 1})


if __name__ == "__main__":
    unittest.main()
