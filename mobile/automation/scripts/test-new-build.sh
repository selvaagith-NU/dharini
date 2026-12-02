#!/usr/bin/env bash
# Test a NEW build that developers just pushed (the local version of what CI
# does automatically). Works from the repo checkout, against ISOLATED backends
# on this Mac only - never demo, staging or production.
#
#   scripts/test-new-build.sh changes [ref]   what changed since the build we
#                                             tested, and which tests it touches
#   scripts/test-new-build.sh api [ref]       build the new backend as a SECOND
#                                             test backend (port 4200, own DB),
#                                             seed it, run the API tests; does
#                                             NOT touch the emulator or the
#                                             main backend on port 4100
#   scripts/test-new-build.sh down            remove the second backend
#   scripts/test-new-build.sh phone [ref] [apk-tag]
#                                             switch the MAIN backend (4100) to the
#                                             new commit and install the new APK on
#                                             the emulator (use when nothing else
#                                             is running on the emulator)
#
# ref      default origin/staging.   apk-tag  default staging-latest.
# The commit we last tested is in e2e-backend/TESTED_COMMIT.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$(git rev-parse --show-toplevel)"
CMD="${1:-changes}"; REF="${2:-origin/staging}"
BASE="$(cat e2e-backend/TESTED_COMMIT 2>/dev/null || echo c3c453b)"
OUT_ROOT="new-build-results"

fetch() { git -C "$REPO" fetch -q origin "${REF#origin/}" 2>/dev/null || true; SHA="$(git -C "$REPO" rev-parse --short "$REF")"; }

changes() {
  fetch
  echo "Tested build: $BASE    New build: $SHA ($REF)"
  if [ "$(git -C "$REPO" rev-parse "$BASE")" = "$(git -C "$REPO" rev-parse "$SHA")" ]; then echo "Nothing new: the build is the one we tested."; return 0; fi
  echo; echo "== Commits"; git -C "$REPO" log --oneline "$BASE..$REF" | head -30
  echo; echo "== Changed code (backend/src, mobile/lib, web/src)"
  git -C "$REPO" diff --stat "$BASE" "$REF" -- backend/src mobile/lib web/src | tail -40
  echo; echo "== Which of our tests this touches"
  FILES="$(git -C "$REPO" diff --name-only "$BASE" "$REF" -- backend/src mobile/lib web/src)"
  hit() { echo "$FILES" | grep -Eq "$1" && printf '  %-34s -> %s\n' "$2" "$3" || true; }
  hit 'backend/src/modules/visits'                         "server: visits"            "test/api/time + load; specs visit-*, offline, field-*"
  hit 'backend/src/modules/samples|lab-tests'              "server: samples / lab"     "test/api/permissions (lab), visit-same-animal-twice; visit-* specs"
  hit 'backend/src/modules/(auth|otp)'                     "server: login"             "test/api/security; login-* specs"
  hit 'backend/src/modules/(teams|roles|permissions|casl|users|access)' "server: roles / users" "test/api/permissions, security; team, profile specs"
  hit 'backend/src/modules/sites'                          "server: sites"             "test/api/validation; sites-* specs"
  hit 'backend/src/modules/projects'                       "server: projects"          "all API tests (project scope); home-dashboard"
  hit 'mobile/lib/views/(visits|samplecollection)'         "app: visit / samples"      "visit-*, form-validation, field-* specs"
  hit 'mobile/lib/views/sites'                             "app: sites"                "sites-* specs, form-validation"
  hit 'mobile/lib/views/(auth|onboarding)'                 "app: login"                "login-* specs"
  hit 'mobile/lib/(services|hooks)/(sync|database|visit_draft|connectivity)' "app: sync / drafts" "offline, field-sync-interrupted, field-upgrade, performance"
  hit 'mobile/lib/views/home|statistics'                   "app: home"                 "home-dashboard"
  hit '^web/'                                              "web app"                   "not the mobile suite - the website suite (Friday)"
  echo "  (anything else: run the full regression)"
}

api() {
  fetch
  [ "$SHA" = "$(git -C "$REPO" rev-parse --short "$BASE")" ] && echo "Note: this is the build we already tested."
  OUT="$OUT_ROOT/$SHA"; mkdir -p "$OUT"
  WT="${TMPDIR:-/tmp}/dharini-new-src"
  git -C "$REPO" worktree remove --force "$WT" 2>/dev/null || true
  git -C "$REPO" worktree add --detach "$WT" "$REF" >/dev/null
  # a copy of the compose file with its own names and ports: project dharini-e2e-new, API on 4200
  sed -e 's/^name: dharini-e2e$/name: dharini-e2e-new/' \
      -e 's/dharini-e2e-postgres/dharini-e2e-new-postgres/; s/dharini-e2e-redis/dharini-e2e-new-redis/; s/dharini-e2e-backend/dharini-e2e-new-backend/' \
      -e 's/127.0.0.1:55432:/127.0.0.1:55433:/; s/127.0.0.1:56379:/127.0.0.1:56380:/; s/127.0.0.1:4100:4000/127.0.0.1:4200:4000/' \
      e2e-backend/docker-compose.yml > e2e-backend/docker-compose.new-build.yml
  echo "Building the backend of $SHA as a second test backend (port 4200) ..."
  ( cd e2e-backend && BACKEND_SRC="$WT/backend" docker compose -p dharini-e2e-new -f docker-compose.new-build.yml up -d --build )
  for i in $(seq 1 90); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4200/projects || true)" = 401 ] && break
    [ "$i" = 90 ] && { echo "Second backend did not come up"; docker logs dharini-e2e-new-backend --tail 80; exit 1; }
    sleep 5
  done
  E2E_API=http://127.0.0.1:4200 node e2e-backend/seed.mjs
  export E2E_API=http://127.0.0.1:4200 E2E_PG_CONTAINER=dharini-e2e-new-postgres TEST_OTP=123456
  echo "== API gate (known bugs excluded)"
  set +e
  node --test --test-concurrency=1 --test-reporter=spec --test-skip-pattern="KNOWN BUG" "test/api/**/*.api.mjs" 2>&1 | tee "$OUT/api-gate.log" | grep -E "^ℹ (tests|pass|fail)|^✖ " ; GATE=${PIPESTATUS[0]}
  echo "== Known bugs"
  node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern="KNOWN BUG" "test/api/**/*.api.mjs" > "$OUT/api-known-bugs.log" 2>&1
  set -e
  bash scripts/ci-known-bugs-summary.sh "$OUT/api-known-bugs.log" "API known bugs on $SHA" | tee "$OUT/known-bugs-summary.md"
  echo; [ "$GATE" = 0 ] && echo "GATE: PASS - nothing that worked before is broken (API)" || echo "GATE: FAIL - see $OUT/api-gate.log"
  echo "Results in mobile/automation/$OUT/   (remove the second backend with: scripts/test-new-build.sh down)"
}

down() {
  ( cd e2e-backend && [ -f docker-compose.new-build.yml ] && docker compose -p dharini-e2e-new -f docker-compose.new-build.yml down -v ) || true
  rm -f e2e-backend/docker-compose.new-build.yml
  git -C "$REPO" worktree remove --force "${TMPDIR:-/tmp}/dharini-new-src" 2>/dev/null || true
  echo "Second test backend removed."
}

phone() {
  fetch; TAG="${3:-staging-latest}"
  echo "Switching the MAIN test backend (port 4100) to $SHA and installing the app from release $TAG"
  pgrep -f "node.*wdio" >/dev/null && { echo "A phone test run is active - stop it first."; exit 1; }
  WT="${TMPDIR:-/tmp}/dharini-main-src"
  git -C "$REPO" worktree remove --force "$WT" 2>/dev/null || true
  git -C "$REPO" worktree add --detach "$WT" "$REF" >/dev/null
  ( cd e2e-backend && docker compose -p dharini-e2e down >/dev/null 2>&1; BACKEND_SRC="$WT/backend" docker compose -p dharini-e2e up -d --build )
  for i in $(seq 1 90); do [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4100/projects || true)" = 401 ] && break; sleep 5; done
  node e2e-backend/seed.mjs
  mkdir -p /tmp/new-apk
  URL="$(git -C "$REPO" remote get-url origin | sed 's#\.git$##')/releases/download/$TAG/dharini-staging.apk"
  curl -fsSL -o /tmp/new-apk/dharini-staging.apk "$URL" || { echo "Could not download $URL (is the release published?)"; exit 1; }
  bash scripts/make-e2e-apk.sh /tmp/new-apk/dharini-staging.apk apps/dharini-staging-e2e.apk http://10.0.2.2:4100/
  adb install -r apps/dharini-staging-e2e.apk
  echo "Ready: backend $SHA on 4100, app $(adb shell dumpsys package com.example.es_platform_mobile | grep -m1 versionName). Run the phone suite now (label the results 'after')."
}

case "$CMD" in
  changes) changes ;; api) api ;; down) down ;; phone) phone "$@" ;;
  *) sed -n 2,22p "$0" ;;
esac
