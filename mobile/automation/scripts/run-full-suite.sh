#!/usr/bin/env bash
# The WHOLE phone suite as one sequential run (use for a baseline, and again
# after a new build so the two can be compared with scripts/compare-runs.mjs).
#
#   scripts/run-full-suite.sh <label>        results in suite-results/<label>/
#   caffeinate -i scripts/run-full-suite.sh before     (keeps the Mac awake)
#
# Phases (strictly one after the other - never two runs on the emulator):
#  1 main regression      everything except the specs that must run alone
#  2 run-alone field specs (restart the backend / move the clock / re-install)
#  3 CSV download          needs the debuggable APK
#  4 performance           last, on an otherwise idle Mac
# About 4-5 hours. Needs: emulator, Appium, the test backend (see README).
set -uo pipefail
cd "$(dirname "$0")/.."
LABEL="${1:?usage: $0 <label>   e.g. before / after}"
L="suite-results/$LABEL"; mkdir -p "$L"
ISOLATED="field-session-expiry field-slow-network field-clock field-upgrade"
EXCL=(); for s in $ISOLATED visit-download performance-phone; do EXCL+=(--exclude "./test/specs/$s.e2e.js"); done
restore() { adb shell cmd connectivity airplane-mode disable; adb shell settings put global auto_time 1; adb shell settings put system font_scale 1.0; }
echo "PHASE1 START $(date)" > "$L/status.txt"
npx wdio run ./wdio.conf.js "${EXCL[@]}" > "$L/phase1-main.log" 2>&1; echo "PHASE1 EXIT $? $(date)" >> "$L/status.txt"
for s in $ISOLATED; do
  npx wdio run ./wdio.conf.js --spec "./test/specs/$s.e2e.js" > "$L/phase2-$s.log" 2>&1; echo "PHASE2 $s EXIT $? $(date)" >> "$L/status.txt"; restore
done
APP_PATH=./apps/dharini-staging-e2e-debuggable.apk npx wdio run ./wdio.conf.js --spec ./test/specs/visit-download.e2e.js > "$L/phase3-csv.log" 2>&1; echo "PHASE3 csv EXIT $? $(date)" >> "$L/status.txt"
npx wdio run ./wdio.conf.js --spec ./test/specs/performance-phone.e2e.js > "$L/phase4-perf.log" 2>&1; echo "PHASE4 perf EXIT $? $(date)" >> "$L/status.txt"
restore; echo "DONE $(date)" >> "$L/status.txt"
