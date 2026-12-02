#!/usr/bin/env bash
# ASSISTED, READ-ONLY check of the real DEMO app. Run it in YOUR terminal
# (it waits for you to log in):
#
#   scripts/demo-assisted.sh
#
# What it does:
#  1. checks the emulator is free and that apps/dharini-staging.apk really
#     points to the demo server (https://api.demo.dharini.artpark.ai/)
#  2. replaces the local-test app on the emulator with that demo app
#  3. waits while YOU log in on the emulator (the OTP comes to your email)
#  4. runs test/specs/demo-readonly.e2e.js - it only LOOKS: tabs, lists, one
#     site opened to read. Never taps Add Visit / Create Site / Submit / Skip /
#     Revisit / Delete / Logout; no fixtures, no local backend.
#  5. puts the local-test app back (and logs you out of the demo app)
#
# Nothing on the demo is created, changed or deleted.
set -uo pipefail
cd "$(dirname "$0")/.."
DEMO_APK=apps/dharini-staging.apk
E2E_APK=apps/dharini-staging-e2e.apk
PKG=com.example.es_platform_mobile

[ -f "$DEMO_APK" ] || { echo "Missing $DEMO_APK (the original staging APK)"; exit 1; }
URL="$(unzip -p "$DEMO_APK" assets/flutter_assets/.env 2>/dev/null | grep -m1 '^API_BASE_URL=' | cut -d= -f2)"
echo "The app in $DEMO_APK talks to: $URL"
case "$URL" in
  https://api.demo.dharini.artpark.ai*) ;;
  *) echo "Unexpected server address - this script is for the DEMO app only. Stopping."; exit 1 ;;
esac
if pgrep -f "node.*wdio" >/dev/null; then echo "A phone test run is active on the emulator - stop it first."; exit 1; fi
adb devices | grep -q 'emulator-.*device$' || { echo "Start the emulator first."; exit 1; }

restore() {
  echo; echo "Putting the local-test app back ..."
  adb uninstall "$PKG" >/dev/null 2>&1
  [ -f "$E2E_APK" ] && adb install -r "$E2E_APK" >/dev/null 2>&1 && echo "Local-test app restored."
}
trap restore EXIT

echo "Installing the DEMO app on the emulator (replaces the local-test app for now) ..."
adb uninstall "$PKG" >/dev/null 2>&1
adb install -r "$DEMO_APK" >/dev/null || { echo "Install failed"; exit 1; }
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION CAMERA; do adb shell pm grant "$PKG" android.permission.$p 2>/dev/null; done
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
cat <<MSG

==> NOW, on the emulator:
    1. Log in to the DEMO app with your own account (email or phone + the OTP
       that arrives in your inbox / phone).
    2. If asked, choose the project.
    3. Wait until you see the HOME screen with the bottom tabs.
    4. Do NOT tap anything else.
MSG
read -r -p "Press ENTER when the emulator shows the Home screen ... " _
echo "Running the read-only check (about 3 minutes) ..."
DEMO=1 CLEAN=0 TIDY=0 npx wdio run ./wdio.conf.js --spec ./test/specs/demo-readonly.e2e.js 2>&1 | tee demo-readonly.log | grep -E "\[demo\]|✓|✖|passing|failing"
echo; echo "Screenshots: mobile/automation/screenshots/demo-*.png   Full log: demo-readonly.log"
