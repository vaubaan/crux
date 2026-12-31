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
npx crux init shop >/dev/null
(cd shop && npx crux check)
if command -v python3 >/dev/null; then
  npx crux init shop-python --stack python >/dev/null
  (cd shop-python && npx crux check --no-mutation)
fi
if command -v cargo >/dev/null; then
  npx crux init shop-rust --stack rust >/dev/null
  (cd shop-rust && npx crux check --no-mutation)
fi
echo "$tarball"
