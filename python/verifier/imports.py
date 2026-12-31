"""Lists what Python files import, without running them. Used to see whether code
outside the container reaches the logic directly instead of going through the app.

    stdin   {"src": "<import root>", "files": ["<absolute path>", ...]}
    stdout  {"<absolute path>": [["dotted.module", "name" or null], ...]}

`import a.b` gives ["a.b", null]; `from a.b import c` gives ["a.b", "c"], where c may be
a name defined in a.b or a submodule: the verifier tells them apart by the files it finds.
"""
import ast
import json
import os
import sys


def imports_of(path, src):
    with open(path, encoding="utf-8") as handle:
        tree = ast.parse(handle.read(), filename=path)
    package = os.path.relpath(os.path.dirname(path), src).replace(os.sep, ".")
    package = [] if package == "." else package.split(".")
    found = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found.extend([alias.name, None] for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            base = package[: len(package) - (node.level - 1)] if node.level else []
            module = ".".join(base + ([node.module] if node.module else []))
            for alias in node.names:
                if module:
                    found.append([module, alias.name])
                elif alias.name != "*":
                    found.append([alias.name, None])
    return found


def main():
    job = json.load(sys.stdin)
    out = {}
    for path in job["files"]:
        try:
            out[path] = imports_of(path, job["src"])
        except (OSError, SyntaxError):
            out[path] = []
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
