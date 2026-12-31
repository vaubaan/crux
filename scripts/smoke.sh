#!/usr/bin/env bash
# Packs the package, installs the tarball in a fresh project outside the repository,
# and checks that a new project is green. Prints the tarball path on the last line.
#   scripts/smoke.sh [output-dir]
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$(mktemp -d)}"
mkdir -p "$out"
(cd "$root" && npm pack --pack-destination "$out" >/dev/null)
tarball="$(ls "$out"/vaubaan-crux-*.tgz)"

# The Rust instrumenter must ship prebuilt: users should not need cargo to verify TypeScript or Python.
listing="$(tar -tzf "$tarball")"
for file in dist/rust/crux_instrument.wasm dist/src/cli.js python/crux/kernel.py rust/crux/Cargo.toml; do
  grep -qx "package/$file" <<<"$listing" || { echo "missing $file in $tarball" >&2; exit 1; }
done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
npm init -y >/dev/null
npm install --save-dev --ignore-scripts "$tarball" >/dev/null
# The runtime-only entry resolves from the installed package (edge functions bundle it).
node --input-type=module -e "import { createRuntime, canonical } from '@vaubaan/crux/runtime'; if (typeof createRuntime !== 'function' || canonical({ b: 1, a: 2 }) !== '{\"a\":2,\"b\":1}') process.exit(1);"

# The real layout of an adopter: the verifier is installed inside the project it checks.
inside() {
  (cd "$1" && { test -f package.json || npm init -y >/dev/null; } && npm install --save-dev --ignore-scripts "$tarball" >/dev/null && npx crux check "${@:2}")
}

npx crux init shop >/dev/null
inside shop
if command -v python3 >/dev/null; then
  npx crux init shop-python --stack python >/dev/null
  inside shop-python --no-mutation
fi
if command -v cargo >/dev/null; then
  npx crux init shop-rust --stack rust >/dev/null
  inside shop-rust --no-mutation
fi
echo "$tarball"
