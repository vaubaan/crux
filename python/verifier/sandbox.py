"""The Python sandbox. Started by the verifier as `python3 -I -B sandbox.py <in> <out>`,
with an empty environment. It is the only place where project code is executed.

Three layers keep verified code away from the outside world:

    imports    project files are loaded by a finder that knows each file's zone; only an
               allow-list of standard modules and declared packages can be imported
    tripwires  clock, randomness and console functions report whoever calls them
    audit      an interpreter audit hook refuses processes, sockets and file writes

This is interpreter-level isolation. It stops shortcuts, not a determined attacker:
run the verifier in a container without network when that matters.
"""
import builtins
import importlib.abc
import importlib.machinery
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

from instrument import Cx, instrument  # noqa: E402
from crux import host  # noqa: E402
from crux.model import Sim  # noqa: E402

_open, _exec = open, exec

ALLOWED_STDLIB = frozenset({
    "__future__", "abc", "base64", "binascii", "bisect", "collections", "copy", "dataclasses", "datetime",
    "decimal", "enum", "fractions", "functools", "hashlib", "heapq", "hmac", "itertools", "json", "math",
    "numbers", "operator", "re", "statistics", "string", "struct", "textwrap", "types", "typing",
    "unicodedata",
})
MAY_IMPORT = {"pure": ("pure", "spec"), "spec": ("spec", "pure"), "sim": ("sim", "pure", "spec")}


class Sandbox:
    def __init__(self, job):
        self.root = os.path.realpath(job["root"])
        self.src = os.path.dirname(os.path.join(self.root, job["sim"]))
        self.zones = job["zones"]
        self.packages = frozenset(job.get("allowPackages", []))
        self.mutation = bool(job.get("mutation"))
        self.registry = {"statements": [], "mutants": []}
        self.cx = Cx()
        self.loaded = set()
        self.violations = []
        self.trips = 0
        self.last_trip = ""
        self.quiet = 0

    # --- where things are ----------------------------------------------------------------
    def rel(self, path):
        return os.path.relpath(path, self.root).replace(os.sep, "/")

    def zone(self, path):
        return self.zones.get(self.rel(path), "unknown")

    def locate(self, name):
        """Project file or package directory for a dotted module name, if any."""
        base = os.path.join(self.src, *name.split("."))
        if os.path.isfile(base + ".py"):
            return base + ".py", False
        if os.path.isfile(os.path.join(base, "__init__.py")):
            return os.path.join(base, "__init__.py"), True
        if os.path.isdir(base):
            return base, True
        return None, False

    def caller(self):
        """The frame that called a guarded function, when it is project code."""
        frame = sys._getframe(2)
        return frame if "__crux_zone__" in frame.f_globals else None

    def nearest(self):
        """The innermost project frame on the stack, if any (used to locate a refusal)."""
        frame = sys._getframe(2)
        while frame is not None:
            if "__crux_zone__" in frame.f_globals:
                return frame
            frame = frame.f_back
        return None

    # --- reporting -----------------------------------------------------------------------
    def trip(self, what, frame=None):
        if self.quiet:
            return
        self.trips += 1
        self.last_trip = what
        file, line = "(outside the pure zone)", 0
        if frame is not None:
            file, line = self.rel(frame.f_code.co_filename), frame.f_lineno
        entry = {"what": what, "file": file, "line": line}
        if entry not in self.violations:
            self.violations.append(entry)

    # --- imports -------------------------------------------------------------------------
    def check_import(self, importer, name):
        top = name.split(".")[0]
        if top == "crux":
            return
        source = self.rel(importer)

        def deny(why):
            raise ImportError(f'crux: import denied — {source} imports "{name}": {why}')

        parts = name.split(".")
        found_any = False
        for size in range(1, len(parts) + 1):
            path, _ = self.locate(".".join(parts[:size]))
            if path is None:
                break
            found_any = True
            if os.path.isfile(path):
                target = os.path.realpath(path)
                if not target.startswith(self.root + os.sep):
                    deny("target is outside the project")
                origin, wanted = self.zone(importer), self.zone(target)
                if wanted not in MAY_IMPORT.get(origin, ()):
                    deny(f'a "{origin}" file may not import a "{wanted}" file')
        if found_any:
            return
        if top in ALLOWED_STDLIB and top in sys.stdlib_module_names:
            return
        if top in self.packages:
            return
        if top in sys.stdlib_module_names:
            deny("this standard module is not available to simulated code")
        deny("package is not listed in sandbox.allowPackages")

    def install_imports(self):
        sandbox = self
        real_import = builtins.__import__

        def guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
            # A direct `__import__("x")` call passes no globals: look at who is calling.
            origin = globals if globals is not None else sys._getframe(1).f_globals
            if "__crux_zone__" in origin:
                globals = origin
                full = name
                if level:
                    package = (globals.get("__package__") or "").split(".")
                    package = package[: len(package) - (level - 1)] if level > 1 else package
                    full = ".".join([part for part in package if part] + ([name] if name else []))
                importer = globals["__file__"]
                sandbox.check_import(importer, full)
                for item in fromlist or ():
                    if item != "*" and sandbox.locate(f"{full}.{item}")[0]:
                        sandbox.check_import(importer, f"{full}.{item}")
            return real_import(name, globals, locals, fromlist, level)

        builtins.__import__ = guarded_import

        class Loader(importlib.abc.Loader):
            def __init__(self, path, package):
                self.path, self.package = path, package

            def create_module(self, spec):
                return None

            def exec_module(self, module):
                if os.path.isdir(self.path):
                    return
                zone = sandbox.zone(self.path)
                if zone not in MAY_IMPORT:
                    raise ImportError(f'crux: "{sandbox.rel(self.path)}" is in zone "{zone}" and cannot be loaded in the simulation')
                with _open(self.path, encoding="utf-8") as handle:
                    source = handle.read()
                pure = zone == "pure"
                code = instrument(source, self.path, pure, pure and sandbox.mutation, sandbox.registry)
                sandbox.loaded.add(sandbox.rel(self.path))
                module.__dict__["__crux_zone__"] = zone
                module.__dict__["__cx"] = sandbox.cx
                module.__file__ = self.path
                _exec(code, module.__dict__)

        class Finder(importlib.abc.MetaPathFinder):
            def find_spec(self, name, path=None, target=None):
                if name.split(".")[0] == "crux":
                    return None
                found, package = sandbox.locate(name)
                if found is None:
                    return None
                spec = importlib.machinery.ModuleSpec(name, Loader(found, package), origin=found, is_package=package)
                if package:
                    spec.submodule_search_locations = [found if os.path.isdir(found) else os.path.dirname(found)]
                return spec

        sys.meta_path.insert(0, Finder())

    # --- tripwires -----------------------------------------------------------------------
    def install_tripwires(self):
        sandbox = self

        def wire(module, name, what, fallback):
            real = getattr(module, name, None)
            if real is None:
                return

            def tripwire(*args, **kwargs):
                frame = sandbox.caller()
                if frame is None:
                    return real(*args, **kwargs)
                sandbox.trip(what, frame)
                return fallback

            setattr(module, name, tripwire)

        import datetime
        import random
        import time
        import uuid

        for name in ("time", "time_ns", "monotonic", "monotonic_ns", "perf_counter", "perf_counter_ns"):
            wire(time, name, f"time.{name}() reads the wall clock", 0)
        wire(time, "sleep", "time.sleep() waits outside the simulation", None)
        for name in ("random", "randint", "randrange", "choice", "choices", "shuffle", "sample", "uniform", "getrandbits", "gauss"):
            wire(random, name, f"random.{name}() is not seeded", 0)
        wire(os, "urandom", "os.urandom() is not seeded", b"\0" * 16)
        for name in ("uuid1", "uuid4"):
            wire(uuid, name, f"uuid.{name}() is not seeded", uuid.UUID(int=0))

        real_datetime, real_date = datetime.datetime, datetime.date

        class GuardedDatetime(real_datetime):
            @classmethod
            def now(cls, tz=None):
                frame = sandbox.caller()
                if frame is None:
                    return real_datetime.now(tz)
                sandbox.trip("datetime.now() reads the wall clock", frame)
                return cls.fromtimestamp(0, tz)

            @classmethod
            def utcnow(cls):
                return cls.now()

            @classmethod
            def today(cls):
                return cls.now()

        class GuardedDate(real_date):
            @classmethod
            def today(cls):
                frame = sandbox.caller()
                if frame is None:
                    return real_date.today()
                sandbox.trip("date.today() reads the wall clock", frame)
                return cls(1970, 1, 1)

        datetime.datetime, datetime.date = GuardedDatetime, GuardedDate

        def refuse(name, what, raises=True):
            real = getattr(builtins, name)

            def guarded(*args, **kwargs):
                frame = sandbox.caller()
                if frame is None:
                    return real(*args, **kwargs)
                sandbox.trip(what, frame)
                if raises:
                    raise PermissionError(f"crux: {name}() is not available in the simulation")
                return None

            setattr(builtins, name, guarded)

        refuse("print", "print() bypasses masked logging", raises=False)
        refuse("input", "input() reads from the console")
        refuse("open", "open() touches the filesystem")
        refuse("breakpoint", "breakpoint() stops the simulation")
        for name in ("eval", "exec", "compile"):
            refuse(name, f"{name}() runs code the verifier cannot see")

    # --- audit hook ----------------------------------------------------------------------
    def install_audit(self):
        sandbox = self
        readable = tuple(os.path.realpath(path) for path in {sys.prefix, sys.base_prefix, self.root, os.path.dirname(HERE)})
        process = ("os.system", "os.exec", "os.fork", "os.forkpty", "os.posix_spawn", "os.spawn", "os.startfile", "subprocess.Popen", "pty.spawn")
        network = ("socket.", "urllib.Request", "http.client.", "ftplib.", "smtplib.", "imaplib.", "poplib.", "nntplib.", "telnetlib.", "ssl.", "webbrowser.open")
        native = ("ctypes.dlopen", "ctypes.dlsym", "ctypes.cdata", "ctypes.call_function")
        writes = ("os.remove", "os.rename", "os.rmdir", "os.mkdir", "os.chmod", "os.chown", "os.link", "os.symlink", "os.truncate", "os.unlink", "os.utime", "shutil.", "tempfile.")

        def deny(what):
            sandbox.trip(what, sandbox.nearest())
            raise PermissionError(f"crux: {what}")

        def hook(event, args):
            if event == "open":
                path, mode = args[0], args[1] or "r"
                if isinstance(path, int):
                    return
                if any(flag in str(mode) for flag in "wax+"):
                    deny(f"open({path!r}) for writing touches the filesystem")
                real = os.path.realpath(os.fsdecode(path))
                if not real.startswith(readable):
                    deny(f"open({path!r}) reads outside the project")
                return
            if event.startswith(process):
                deny(f"{event} starts a process")
            if event.startswith(network):
                deny(f"{event} opens a network connection")
            if event.startswith(native):
                deny(f"{event} loads native code")
            if event.startswith(writes):
                deny(f"{event} touches the filesystem")

        sys.addaudithook(hook)

    # --- the simulation ------------------------------------------------------------------
    def load(self, entry):
        name = os.path.splitext(os.path.basename(entry))[0]
        module = importlib.import_module(name)
        sim = getattr(module, "sim", None)
        if not isinstance(sim, Sim):
            raise TypeError(f'crux: "{self.rel(entry)}" must define `sim = define_sim(...)`.')
        return sim

    def orphans(self):
        registry = {"statements": [], "mutants": []}
        self.quiet += 1
        try:
            for file, zone in sorted(self.zones.items()):
                if zone == "pure" and file.endswith(".py") and file not in self.loaded:
                    with _open(os.path.join(self.root, file), encoding="utf-8") as handle:
                        instrument(handle.read(), os.path.join(self.root, file), True, False, registry)
        finally:
            self.quiet -= 1
        return [{**item, "file": self.rel(item["file"])} for item in registry["statements"]]

    def registry_out(self):
        fix = lambda items: [{**item, "file": self.rel(item["file"])} for item in items]  # noqa: E731
        return {"statements": fix(self.registry["statements"]), "mutants": fix(self.registry["mutants"])}


def main():
    requests = _open(sys.argv[1], "rb")
    replies = _open(sys.argv[2], "wb")

    def send(payload):
        replies.write(json.dumps(payload, allow_nan=False, separators=(",", ":")).encode() + b"\n")
        replies.flush()

    job = json.loads(requests.readline())
    sandbox = Sandbox(job)
    sandbox.install_imports()
    sandbox.install_tripwires()
    sandbox.install_audit()
    try:
        entry = os.path.join(sandbox.root, job["sim"])
        if not os.path.isfile(entry):
            send({"e": f'Simulation entry "{job["sim"]}" does not exist.', "kind": "no_sim"})
            return
        sim = sandbox.load(entry)
        send({"r": host.describe(sim)})
    except BaseException as error:  # anything at load time is a report, not a crash
        text = str(error)
        send({"e": text if text.startswith("crux:") else f"{type(error).__name__}: {text}", "kind": "import_denied" if "import denied" in text else "load_failed"})
        return

    cx = sandbox.cx
    while True:
        line = requests.readline()
        if not line:
            return
        request = json.loads(line)
        op = request["op"]
        cx.left = cx.LOOP_BUDGET
        try:
            if op == "mutant":
                cx.m = request["id"]
                result = None
            elif op == "coverage":
                result = sorted(cx.hit)
            elif op == "registry":
                result = sandbox.registry_out()
            elif op == "violations":
                result = sandbox.violations
            elif op == "orphans":
                result = sandbox.orphans()
            else:
                result = host.handle(sim, request)
            reply = {"r": result}
        except BaseException as error:
            reply = {"e": f"{type(error).__name__}: {error}"}
        reply["t"] = [sandbox.trips, sandbox.last_trip]
        try:
            send(reply)
        except (TypeError, ValueError) as error:
            send({"e": f"CruxError: result is not plain JSON: {error}", "t": [sandbox.trips, sandbox.last_trip]})


if __name__ == "__main__":
    main()
