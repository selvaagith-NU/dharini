#!/usr/bin/env bash
# Turns a test log into a short Markdown table for the GitHub run summary:
# which KNOWN BUG tests now PASS (= the bug is fixed) and which are still open.
#
#   scripts/ci-known-bugs-summary.sh <log-file> "<title>" >> "$GITHUB_STEP_SUMMARY"
#
# Understands both log styles: node:test ("✔ / ✖ KNOWN BUG: ...") and
# wdio/mocha ("✓ / ✖ KNOWN BUG F70: ..."). A finding counts as FIXED only when
# every test tagged with its number passes (some findings have several tests).
set -uo pipefail
LOG="${1:?usage: $0 <log-file> <title>}"; TITLE="${2:-Known bugs}"
[ -s "$LOG" ] || { echo "### $TITLE"; echo "_no results (the step did not run)_"; exit 0; }
RESULT=$(awk '
  /(✔|✓|✖).*KNOWN BUG F[0-9]+/ {
    st = ($0 ~ /✖/) ? "fail" : "pass"
    match($0, /KNOWN BUG F[0-9]+/); id = substr($0, RSTART + 10, RLENGTH - 10)
    if (st == "fail") failed[id] = 1; all[id] = 1
  }
  END { for (id in all) print (failed[id] ? "open " : "fixed ") id }' "$LOG" | sort -t F -k2 -n)
FIXED=$(printf '%s\n' "$RESULT" | awk '$1=="fixed"{print $2}' | paste -sd, - | sed 's/,/, /g')
OPEN=$(printf '%s\n' "$RESULT" | awk '$1=="open"{print $2}' | paste -sd, - | sed 's/,/, /g')
NF=$(printf '%s\n' "$RESULT" | grep -c '^fixed' || true); NO=$(printf '%s\n' "$RESULT" | grep -c '^open' || true)
echo "### $TITLE"; echo
if [ "$NF" -gt 0 ]; then
  echo "**$NF finding(s) now PASS - the bug looks FIXED:** $FIXED"; echo
  echo '> Update `docs/bugs.mjs` and `COVERAGE.md`, turn the test into a normal test and close the ticket.'; echo
else
  echo "No known bug is fixed yet."; echo
fi
echo "Still open (red on purpose): **$NO** finding(s)${OPEN:+ - $OPEN}"
