#!/bin/sh
# Updates resources/wasm with the vasmm68k_mot WebAssembly build attached to a
# release of the prb28/vasm-private repository (needs gh, logged in with access to it).
# Usage: scripts/build/updateVasmWasm.sh <release tag>
set -eu
tag="${1:?usage: $0 <release tag of prb28/vasm-private>}"
dest="$(cd "$(dirname "$0")/../.." && pwd)/resources/wasm"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
gh release download "$tag" -R prb28/vasm-private -p vasmm68k_mot-wasm.zip -D "$tmp"
unzip -q -o "$tmp/vasmm68k_mot-wasm.zip" -d "$tmp/wasm"
mkdir -p "$dest"
cp "$tmp/wasm/vasmm68k_mot_wasm.js" "$tmp/wasm/vasmm68k_mot_wasm.wasm" "$dest/"
echo "resources/wasm updated from vasm-private $tag"
