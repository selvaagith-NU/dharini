#!/usr/bin/env bash
# Makes a "debuggable" copy of the e2e APK, so tests can read files the app
# writes into its private storage (e.g. the CSV made by "download" on a
# completed visit). Only the android:debuggable flag is added; the app code is
# unchanged. FOR THE LOCAL TEST BUILD ONLY - never distribute it.
#
# Usage:
#   scripts/make-debuggable-apk.sh [input.apk] [output.apk]
# Defaults:
#   input   apps/dharini-staging-e2e.apk
#   output  apps/dharini-staging-e2e-debuggable.apk
#
# Needs: apktool (brew install apktool), Android SDK build-tools, Java.
# Then install it in place of the normal e2e APK:
#   adb uninstall com.example.es_platform_mobile
#   adb install apps/dharini-staging-e2e-debuggable.apk
# and run tests with APP_PATH=./apps/dharini-staging-e2e-debuggable.apk
# (only needed for visit-download.e2e.js; everything else works with either).
set -euo pipefail

IN="${1:-apps/dharini-staging-e2e.apk}"
OUT="${2:-apps/dharini-staging-e2e-debuggable.apk}"
[ -f "$IN" ] || { echo "Input APK not found: $IN" >&2; exit 1; }
command -v apktool >/dev/null || { echo "apktool is not installed (brew install apktool)" >&2; exit 1; }

ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 1) Decode (resources + manifest; code is left as-is)
apktool d -s -f -o "$WORK/src" "$IN" >/dev/null

# 2) Add android:debuggable="true" to <application>
M="$WORK/src/AndroidManifest.xml"
if grep -q 'android:debuggable=' "$M"; then
  sed -i '' -E 's/android:debuggable="false"/android:debuggable="true"/' "$M"
else
  sed -i '' -E 's/<application /<application android:debuggable="true" /' "$M"
fi
grep -q 'android:debuggable="true"' "$M" || { echo "Could not set debuggable" >&2; exit 1; }

# 3) Rebuild, align, sign with the debug key (same key as make-e2e-apk.sh)
apktool b -o "$WORK/unsigned.apk" "$WORK/src" >/dev/null
"$BT/zipalign" -p -f 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out "$OUT" "$WORK/aligned.apk"
"$BT/apksigner" verify "$OUT"

# 4) Same server address as the input (sanity check)
echo "API in output: $(unzip -p "$OUT" assets/flutter_assets/.env | grep '^API_BASE_URL=')"
echo "Created $OUT (debuggable)"
