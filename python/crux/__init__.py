"""Crux for Python.

An application is a set of actions over a plain-JSON state. Every action goes through
the same kernel in simulation and in production: guard, run, vet, mask.

Everything that crosses a boundary is plain JSON: dicts, lists, strings, numbers,
booleans and None. Principals, effects and steps are therefore plain dicts.
"""
from .model import (
    Action,
    App,
    Cloud,
    CruxError,
    Ctx,
    Fake,
    Law,
    Sim,
    World,
    action,
    allow,
    change,
    define_app,
    define_cloud,
    define_fake,
    define_sim,
    deny,
    effect,
    law,
    step,
)
from .kernel import dispatch, guard, mask, policy_matrix
from .runtime import MemoryStore, Runtime, create_runtime

__all__ = [
    "Action", "App", "Cloud", "CruxError", "Ctx", "Fake", "Law", "Sim", "World",
    "action", "allow", "change", "define_app", "define_cloud", "define_fake", "define_sim", "deny",
    "effect", "law", "step", "dispatch", "guard", "mask", "policy_matrix",
    "MemoryStore", "Runtime", "create_runtime",
]
