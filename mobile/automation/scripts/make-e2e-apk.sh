#!/usr/bin/env bash
# Makes an "e2e" copy of a Dharini staging APK that talks to the LOCAL isolated
# test backend instead of the server baked into the original build.
#
# Why this works: the Flutter app reads its server address from a config file
# bundled inside the APK (assets/flutter_assets/.env, key API_BASE_URL). We swap
# that one line, re-sign with the standard Android debug key, and the app is
# otherwise identical. No Flutter SDK needed.
#
# Usage:
#   scripts/make-e2e-apk.sh <input-staging.apk> [output.apk] [api-url]
#
# Defaults:
#   output  apps/dharini-staging-e2e.apk
#   api-url http://10.0.2.2:4100/   (the Android emulator's alias for your Mac,
#                                    where e2e-backend/ listens on port 4100)
#
# Needs: Android SDK build-tools (zipalign, apksigner), Java, unzip, zip.
# After installing, remember: a re-signed APK cannot update the original app,
# so first run:  adb uninstall com.example.es_platform_mobile
set -euo pipefail

IN="${1:?Usage: $0 <input-staging.apk> [output.apk] [api-url]}"
OUT="${2:-apps/dharini-staging-e2e.apk}"
API_URL="${3:-http://10.0.2.2:4100/}"

[ -f "$IN" ] || { echo "Input APK not found: $IN" >&2; exit 1; }

# Safety: never produce a build for a production address by accident.
case "$API_URL" in
  http://10.0.2.2:*|http://127.0.0.1:*|http://localhost:*|http://192.168.*) ;;
  *) echo "Refusing: $API_URL is not a local address." >&2; exit 1 ;;
esac

ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
for t in zipalign apksigner; do
  [ -x "$BT/$t" ] || { echo "Missing $t in $BT" >&2; exit 1; }
done

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/new/assets/flutter_assets"

# 1) Same config, only the API address changed
unzip -p "$IN" assets/flutter_assets/.env > "$WORK/orig.env"
sed -E "s#^API_BASE_URL=.*#API_BASE_URL=${API_URL}#" "$WORK/orig.env" > "$WORK/new/assets/flutter_assets/.env"

# 2) Copy the APK, replace the config, drop the old signature
cp "$IN" "$WORK/unsigned.apk"
( cd "$WORK/new" && zip -q -X ../unsigned.apk assets/flutter_assets/.env )
zip -q -d "$WORK/unsigned.apk" 'META-INF/*' || true

# 3) Align and sign with the standard debug key (created if missing)
KS="$HOME/.android/debug.keystore"
if [ ! -f "$KS" ]; then
  mkdir -p "$HOME/.android"
  keytool -genkeypair -keystore "$KS" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$BT/zipalign" -p -f 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
mkdir -p "$(dirname "$OUT")"
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out "$OUT" "$WORK/aligned.apk"
"$BT/apksigner" verify "$OUT"

echo "Created $OUT  (API_BASE_URL=$API_URL)"
