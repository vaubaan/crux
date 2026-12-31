"""Host tests. Run: python3 -m unittest discover -s python/tests  (from the repository root)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from crux.host import _world  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()
