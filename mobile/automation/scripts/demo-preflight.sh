#!/usr/bin/env bash
# Read-only pre-flight check before a demo (changes nothing).
#   ./scripts/demo-preflight.sh
# Every line must say OK. Run it the night before and again 10 minutes before.
cd "$(dirname "$0")/.."
ok=0; bad=0
check() { # name, command that succeeds when OK, hint
  if eval "$2" >/dev/null 2>&1; then echo "OK    $1"; ok=$((ok+1)); else echo "FAIL  $1   -> $3"; bad=$((bad+1)); fi
}
check "Docker is running"                    "docker info"                                                  "start Docker Desktop"
check "Test backend up (127.0.0.1:4100)"     "[ \"\$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4100/projects)\" = 401 ]"  "cd e2e-backend && docker compose -p dharini-e2e up -d"
check "Seeded (e2e-collector2 can log in)"   "curl -s -X POST http://127.0.0.1:4100/auth/login-with-email -H 'Content-Type: application/json' -d '{\"email\":\"e2e-collector2@example.com\"}' | grep -q success" "node e2e-backend/seed.mjs"
check "Emulator connected"                   "adb devices | grep -q 'emulator-.*device$'"                   "start the emulator (cold boot)"
check "Emulator booted"                      "[ \"\$(adb shell getprop sys.boot_completed | tr -d '\r')\" = 1 ]" "wait 2 minutes"
check "App installed (e2e build)"            "adb shell pm list packages | grep -q com.example.es_platform_mobile"  "adb install -r apps/dharini-staging-e2e.apk"
check "App version 0.2.10"                   "adb shell dumpsys package com.example.es_platform_mobile | grep -q 'versionName=0.2.10'"  "adb install -r apps/dharini-staging-e2e.apk"
check "Phone clock automatic"                "[ \"\$(adb shell settings get global auto_time | tr -d '\r')\" = 1 ]"  "adb shell settings put global auto_time 1"
check "Airplane mode off"                    "[ \"\$(adb shell settings get global airplane_mode_on | tr -d '\r')\" = 0 ]"  "adb shell cmd connectivity airplane-mode disable"
check "Font size normal (1.0)"               "[ \"\$(adb shell settings get system font_scale | tr -d '\r')\" = 1.0 ]"  "adb shell settings put system font_scale 1.0"
check "Appium listening (4723)"              "curl -s http://127.0.0.1:4723/status | grep -q ready"          "start Appium: appium"
check "Node 21.7+ (wdio.conf uses loadEnvFile)" "node -e 'process.exit(parseInt(process.versions.node)>=22?0:1)'" "nvm use 22"
echo "---"; echo "$ok OK, $bad FAIL"; [ "$bad" = 0 ]
