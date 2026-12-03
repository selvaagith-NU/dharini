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
adb wait-for-device >/dev/null 2>&1 || true
adb shell wm size 720x1600 >/dev/null 2>&1 || true
adb shell wm density 280 >/dev/null 2>&1 || true
echo "screen: $(adb shell wm size 2>/dev/null | tr '\r\n' '  ') $(adb shell wm density 2>/dev/null | tr '\r\n' '  ')"
# the phone's own log after the run (why did the driver crash?), whatever the result
trap 'adb logcat -d -t 40000 > ci-logs/logcat.txt 2>&1 || true; adb shell dumpsys window 2>/dev/null | grep -iE "mCurrentFocus|mFocusedApp" > ci-logs/window-focus.txt || true' EXIT
NOT_KNOWN=(--mochaOpts.grep "KNOWN BUG" --mochaOpts.invert)

# Specs that cannot share the run with others:
#   field-session-expiry  restarts the test backend with another secret
#   field-slow-network    moves the backend to port 4102 behind a relay
#   field-clock           moves the phone clock
#   field-upgrade         needs the OLD APK (apps/*.apk.bak) - not in CI yet
#   visit-download        needs the debuggable APK (scripts/make-debuggable-apk.sh)
ISOLATED=(field-session-expiry field-slow-network field-clock)
#   flow-collect          needs a visit plan from the web suite (qa-handoff/flow-plan.json) - local only
NOT_IN_CI=(field-upgrade visit-download flow-collect)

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
    for s in "${ISOLATED[@]}"; do
      npx wdio run ./wdio.conf.js --spec "./test/specs/$s.e2e.js" "${NOT_KNOWN[@]}" 2>&1 | tee "ci-logs/$s.log"
      [ "${PIPESTATUS[0]}" = 0 ] || status=1
    done
    ;;
  known-bugs)
    # informational: a test passing here means the bug is fixed
    npx wdio run ./wdio.conf.js "${exclude_args[@]}" --mochaOpts.grep "KNOWN BUG" 2>&1 | tee ci-logs/known-bugs.log
    status=${PIPESTATUS[0]}
    ;;
  *) echo "unknown suite: $SUITE" >&2; exit 2 ;;
esac
exit "$status"
