#!/bin/sh
# Updates resources/wasm with the WebAssembly build attached to a release of
# one of the tools' repositories (needs gh, logged in with access to it).
# Usage: scripts/build/updateWasmTools.sh <vasm|vlink|adftools> <release tag>
set -eu
tool="${1:?usage: $0 <vasm|vlink|adftools> <release tag>}"
tag="${2:?usage: $0 <vasm|vlink|adftools> <release tag>}"
case "$tool" in
  vasm)     repo=prb28/vasm-private;  zip=vasmm68k_mot-wasm.zip; modules="vasmm68k_mot" ;;
  vlink)    repo=prb28/vlink-private; zip=vlink-wasm.zip;        modules="vlink" ;;
  # only the tools run by the extension (src/adf.ts)
  adftools) repo=prb28/adftools;      zip=adftools-wasm.zip;     modules="adfcreate adfcopy adfinst adfmakedir" ;;
  *) echo "unknown tool: $tool (vasm, vlink or adftools)" >&2; exit 1 ;;
esac
dest="$(cd "$(dirname "$0")/../.." && pwd)/resources/wasm"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
gh release download "$tag" -R "$repo" -p "$zip" -D "$tmp"
unzip -q -o "$tmp/$zip" -d "$tmp/wasm"
mkdir -p "$dest"
for m in $modules; do
  cp "$tmp/wasm/${m}_wasm.js" "$tmp/wasm/${m}_wasm.wasm" "$dest/"
done
echo "resources/wasm updated from $repo $tag: $modules"
