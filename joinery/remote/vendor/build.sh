#!/bin/sh
# Rebuild three-viewer.min.js from the three.js the desktop app pins (app/package.json),
# with the app's own bundler. No network: everything comes from app/node_modules.
#   sh joinery/remote/vendor/build.sh      (from the repository root, after `npm ci` in app/)
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$here/../../../app" && pwd)"
out="$here/../static/vendor/three-viewer.min.js"
work="$app/node_modules/.cache/joinery-remote-vendor"
mkdir -p "$work"
cp "$here/entry.mjs" "$work/entry.mjs"
(cd "$app" && ./node_modules/.bin/rolldown "$work/entry.mjs" --format esm --minify --file "$work/three-viewer.min.js")
version="$(node -p "require('$app/node_modules/three/package.json').version")"
{
  printf '/* three.js r%s (MIT) with GLTFLoader and OrbitControls: the subset\n' "$version"
  printf '   js/model.js uses, bundled by vendor/build.sh. See joinery/remote/vendor/README.md. */\n'
  cat "$work/three-viewer.min.js"
} > "$out"
rm -rf "$work"
shasum -a 256 "$out"
