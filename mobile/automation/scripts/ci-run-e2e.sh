#!/usr/bin/env bash
# CI only: run the phone (Appium) tests inside the emulator started by
# reactivecircus/android-emulator-runner. Run from mobile/automation.
#
#   scripts/ci-run-e2e.sh smoke        login screens only (pull requests)
#   scripts/ci-run-e2e.sh regression   everything that can share one backend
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
NOT_KNOWN=(--mochaOpts.grep "KNOWN BUG" --mochaOpts.invert)

# Specs that cannot share the run with others:
#   field-session-expiry  restarts the test backend with another secret
#   field-slow-network    moves the backend to port 4102 behind a relay
#   field-clock           moves the phone clock
#   field-upgrade         needs the OLD APK (apps/*.apk.bak) - not in CI yet
#   visit-download        needs the debuggable APK (scripts/make-debuggable-apk.sh)
ISOLATED=(field-session-expiry field-slow-network field-clock)
NOT_IN_CI=(field-upgrade visit-download)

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
