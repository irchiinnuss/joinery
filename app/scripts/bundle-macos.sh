#!/usr/bin/env bash
# Build Joinery.app, the desktop app as a real macOS bundle (its own name, icon and
# bundle id dev.joinery.app, so the Dock and notifications show Joinery), sign it ad hoc
# and print its path. The Tauri bundler builds the shipping profile (release-app).
#
#   app/scripts/bundle-macos.sh                 # frontend, binary, bundle, signature
#   app/scripts/bundle-macos.sh --no-frontend   # reuse app/dist as it is
#
# Launch it with a project (and, when no shell environment reaches it, the Joinery
# checkout that JOINERY_REPO would name):
#   open -a <path>/Joinery.app --args --repo <joinery checkout> <project>
#
# Voice input (src-tauri/src/voice.rs) needs two things in the bundle:
# - src-tauri/Info.plist, merged in by the bundler: NSMicrophoneUsageDescription and
#   NSSpeechRecognitionUsageDescription, the words macOS shows when it first asks.
#   Without them macOS would end the app on asking, so their presence is checked below.
# - src-tauri/Entitlements.plist, signed in here: com.apple.security.device.audio-input.
#   The hardened runtime (--options runtime) blocks the microphone without it.
# Re-signing changes the ad-hoc identity, so macOS may ask for the microphone again.
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "bundle-macos.sh builds a macOS bundle; run it on a Mac." >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET_DIR="${CARGO_TARGET_DIR:-$APP_DIR/../rs/target}"
BUNDLE="$TARGET_DIR/release-app/bundle/macos/Joinery.app"

frontend=1
for arg in "$@"; do
  case "$arg" in
    --no-frontend) frontend=0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

cd "$APP_DIR"
if [[ $frontend == 1 ]]; then
  npm run build
fi

# beforeBuildCommand is emptied: the frontend was built above (or deliberately reused).
# --no-binary-patching leaves target/release-app/joinery-app untouched in place (it may be
# running); the bundle gets its own copy. Signing is done below, ad hoc.
npx tauri build --bundles app --no-sign --no-binary-patching \
  --config '{"build":{"beforeBuildCommand":""}}' \
  -- --profile release-app --locked

if [[ ! -d "$BUNDLE" ]]; then
  echo "The bundler didn't make $BUNDLE." >&2
  exit 1
fi

PLIST="$BUNDLE/Contents/Info.plist"
for key in NSMicrophoneUsageDescription NSSpeechRecognitionUsageDescription; do
  if ! /usr/libexec/PlistBuddy -c "Print :$key" "$PLIST" >/dev/null 2>&1; then
    echo "$PLIST has no $key (from src-tauri/Info.plist); voice input would not work." >&2
    exit 1
  fi
done

# The hardened runtime blocks the microphone unless the entitlement is signed in;
# voice input (src/voice.rs) needs it. codesign rejects XML comments in the file.
ENTITLEMENTS="$APP_DIR/src-tauri/Entitlements.plist"
# Fail clearly, before signing, on a file codesign's AMFI parser would refuse.
if ! /usr/bin/plutil -lint "$ENTITLEMENTS" >/dev/null; then
  echo "bundle-macos.sh: $ENTITLEMENTS isn't a valid property list." >&2
  exit 1
fi
if grep -q '<!--' "$ENTITLEMENTS"; then
  echo "bundle-macos.sh: $ENTITLEMENTS has an XML comment; codesign refuses those (AMFIUnserializeXML). Move the note into this script." >&2
  exit 1
fi
codesign --force --deep --options runtime --entitlements "$ENTITLEMENTS" -s - "$BUNDLE"
codesign --verify --strict "$BUNDLE"
echo "$BUNDLE"
