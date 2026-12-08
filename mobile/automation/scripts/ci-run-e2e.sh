#!/usr/bin/env bash
# CI only: run the phone (Appium) tests inside the emulator started by
# reactivecircus/android-emulator-runner. Run from mobile/automation.
#
#   scripts/ci-run-e2e.sh smoke        login screens only (pull requests)
#   scripts/ci-run-e2e.sh regression   everything that can share one backend
#   scripts/ci-run-e2e.sh regression:K/N   the K-th of N parallel SHARDS of the regression (K = 1..N). The nightly
#                                      runs N jobs at once, each on its own emulator and backend, so no job nears
#                                      GitHub's 6-hour limit. Specs are dealt round-robin from the sorted list,
#                                      so every spec runs in exactly one shard and new specs are picked up alone.
#   scripts/ci-run-e2e.sh isolated     specs that restart the backend / move
#                                      the phone clock - one by one, after
#                                      the regression
#
# KNOWN BUG tests (they fail until the bug is fixed - see docs/bugs.mjs) are
# left out of the gate with mocha's grep/invert; the separate "known bugs"
# run reports whether any of them started passing (= bug fixed).
set -uo pipefail

SUITE="${1:-smoke}"
mkdir -p screenshots ci-logs
# Render fewer pixels: the CI emulator draws everything in software. 720x1600 at 280 dpi is 411 dp wide, exactly like the
# 1080x2400 / 420 dpi pixel_6, so the app lays out the same but costs less than half the drawing work.
# Exported: the health check before every spec (test/support/device-health.mjs) puts the screen back to THIS size.
export NORMAL_WM_SIZE=720x1600 NORMAL_WM_DENSITY=280
adb wait-for-device >/dev/null 2>&1 || true
adb shell wm size 720x1600 >/dev/null 2>&1 || true
adb shell wm density 280 >/dev/null 2>&1 || true
# Hide "… isn't responding" dialogs (run #15: a System UI ANR right after boot covered the app for the whole hour in
# shards 2, 3 and 6 - "Wait" never cleared it). The test DB is brand new, so the 152 MB "backup before clean" that
# wdio's onPrepare writes is pointless here - and it ran exactly when the fresh emulator was most fragile (load 19-25).
adb shell settings put global hide_error_dialogs 1 >/dev/null 2>&1 || true
export CLEAN=0
echo "screen: $(adb shell wm size 2>/dev/null | tr '\r\n' '  ') $(adb shell wm density 2>/dev/null | tr '\r\n' '  ')"
# the phone's own log after the run (why did the driver crash?), whatever the result
trap 'adb logcat -d -t 40000 > ci-logs/logcat.txt 2>&1 || true; adb shell dumpsys window 2>/dev/null | grep -iE "mCurrentFocus|mFocusedApp" > ci-logs/window-focus.txt || true' EXIT
# The runner has 4 cores for the emulator AND the test backend AND Appium. Run 8 showed a load of 17-25 and Android's
# "isn't responding" dialog in two shards (every spec then failed on the Login screen). So: (1) wait until the machine has
# calmed down after the boot, (2) write who uses the CPU every minute to ci-logs/cpu.txt (uploaded with the logs).
(while true; do { date +%T; uptime; ps -eo pcpu,rss,comm --sort=-pcpu | head -8; echo; } >> ci-logs/cpu.txt 2>/dev/null; sleep 60; done) &
CPU_LOG_PID=$!
trap 'kill $CPU_LOG_PID 2>/dev/null; adb logcat -d -t 40000 > ci-logs/logcat.txt 2>&1 || true; adb shell dumpsys window 2>/dev/null | grep -iE "mCurrentFocus|mFocusedApp" > ci-logs/window-focus.txt || true' EXIT
for i in $(seq 1 24); do
  load=$(awk '{print int($1)}' /proc/loadavg 2>/dev/null || echo 0)
  [ "$load" -le 5 ] && break
  echo "[ci] machine busy (load $load) - waiting 10 s before the first test ($i/24)"; sleep 10
done
echo "[ci] load at start: $(cat /proc/loadavg 2>/dev/null)"; ps -eo pcpu,rss,comm --sort=-pcpu 2>/dev/null | head -8
NOT_KNOWN=(--mochaOpts.grep "KNOWN BUG" --mochaOpts.invert)

# Specs that cannot share the run with others:
#   field-session-expiry  restarts the test backend with another secret
#   field-slow-network    moves the backend to port 4102 behind a relay
#   field-clock           moves the phone clock
#   field-upgrade         needs the OLD APK (apps/*.apk.bak) - not in CI yet
#   visit-download        needs the debuggable APK (scripts/make-debuggable-apk.sh)
ISOLATED=(field-session-expiry field-slow-network)
#   flow-collect          needs a visit plan from the web suite (qa-handoff/flow-plan.json) - local only
NOT_IN_CI=(field-upgrade visit-download flow-collect demo-readonly field-clock field-location field-sync-interrupted)  # demo-readonly: logs in to the REAL demo, never in CI. field-clock/-location/-sync-interrupted change the phone clock, GPS switch and airplane mode: on 3 Dec the emulator lost ALL Android services right after each of them (run #9) - they run on the Mac only

exclude_args=()
for s in "${ISOLATED[@]}" "${NOT_IN_CI[@]}"; do exclude_args+=(--exclude "./test/specs/$s.e2e.js"); done

status=0
case "$SUITE" in
  smoke)
    npx wdio run ./wdio.conf.js --spec ./test/specs/login-screen.e2e.js --spec ./test/specs/login-email.e2e.js \
      2>&1 | tee ci-logs/smoke.log
    status=${PIPESTATUS[0]}
    ;;
  regression)
    npx wdio run ./wdio.conf.js "${exclude_args[@]}" "${NOT_KNOWN[@]}" 2>&1 | tee ci-logs/regression.log
    status=${PIPESTATUS[0]}
    ;;
  regression:*)
    shard="${SUITE#regression:}"; k="${shard%/*}"; n="${shard#*/}"
    if ! [[ "$k" =~ ^[0-9]+$ && "$n" =~ ^[0-9]+$ ]] || [ "$k" -lt 1 ] || [ "$k" -gt "$n" ]; then echo "bad shard '$shard' (want K/N with 1<=K<=N)" >&2; exit 2; fi
    spec_args=(); i=0; total=0
    for f in $(ls ./test/specs/*.e2e.js | sort); do
      name="$(basename "$f" .e2e.js)"; skip=0
      for x in "${ISOLATED[@]}" "${NOT_IN_CI[@]}"; do [ "$x" = "$name" ] && skip=1; done
      [ "$skip" = 1 ] && continue
      total=$((total+1))
      if [ $((i % n)) -eq $((k-1)) ]; then spec_args+=(--spec "$f"); fi
      i=$((i+1))
    done
    echo "shard $k/$n runs $(( ${#spec_args[@]} / 2 )) of $total specs:"; printf '  %s\n' "${spec_args[@]}" | grep -v -- '--spec'
    [ "${#spec_args[@]}" -gt 0 ] || { echo "shard $k/$n has no specs" >&2; exit 2; }
    npx wdio run ./wdio.conf.js "${spec_args[@]}" "${NOT_KNOWN[@]}" 2>&1 | tee "ci-logs/regression-$k-of-$n.log"
    status=${PIPESTATUS[0]}
    ;;
  isolated)
    # never share the phone with a test run that is still going (e.g. a known-bugs run stopped by its time limit)
    pkill -f "wdio run" 2>/dev/null && { echo "[ci] stopped a leftover wdio run"; sleep 10; }
    for s in "${ISOLATED[@]}"; do
      npx wdio run ./wdio.conf.js --spec "./test/specs/$s.e2e.js" "${NOT_KNOWN[@]}" 2>&1 | tee "ci-logs/$s.log"
      [ "${PIPESTATUS[0]}" = 0 ] || status=1
    done
    ;;
  known-bugs)
    # informational: a test passing here means the bug is fixed
    # KNOWN_BUGS_LIMIT (e.g. 40m) caps this informational run. The limit sits on wdio ITSELF: a `timeout` around this whole
    # script only stops bash and leaves wdio driving the phone while the next step starts (found 7 Dec 2026).
    limit=(); [ -n "${KNOWN_BUGS_LIMIT:-}" ] && limit=(timeout -k 60s "$KNOWN_BUGS_LIMIT")
    ${limit[@]+"${limit[@]}"} ./node_modules/.bin/wdio run ./wdio.conf.js "${exclude_args[@]}" --mochaOpts.grep "KNOWN BUG" 2>&1 | tee ci-logs/known-bugs.log
    status=${PIPESTATUS[0]}
    [ "$status" = 124 ] && echo "[ci] known-bugs run stopped at its ${KNOWN_BUGS_LIMIT} limit (informational only)"
    pkill -f "wdio run" 2>/dev/null || true
    ;;
  *) echo "unknown suite: $SUITE" >&2; exit 2 ;;
esac
exit "$status"
