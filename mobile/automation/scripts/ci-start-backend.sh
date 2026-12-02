#!/usr/bin/env bash
# CI only: start the ISOLATED test backend from THIS checkout's backend/ code,
# wait until it answers, and seed the test users / projects.
#
#   scripts/ci-start-backend.sh        (run from mobile/automation)
#
# - e2e-backend/.env is made from .env.example with throw-away secrets for this
#   run (no repository secrets needed: ALLOW_FIXED_OTP=true makes every login
#   code 123456 on this local backend only).
# - The backend listens on 127.0.0.1:4100 - the emulator reaches it as
#   10.0.2.2:4100, the address baked into the e2e APK (scripts/make-e2e-apk.sh).
# - Never points at demo / staging / production.
set -euo pipefail

cd "$(dirname "$0")/.."
ENV=e2e-backend/.env
if [ ! -f "$ENV" ]; then
  sed -e "s#^DB_PASSWORD=.*#DB_PASSWORD=$(openssl rand -hex 16)#" \
      -e "s#^JWT_SECRET=.*#JWT_SECRET=$(openssl rand -hex 32)#" \
      e2e-backend/.env.example > "$ENV"
fi

# Which backend code: it MUST match the code the APK was built from, or the
# app and API disagree. The APK under test is the staging-latest release, so
# by default the backend is built from the same tag. BACKEND_REF=checkout
# builds this checkout's backend/ instead (only meaningful together with an
# APK built from the same commit).
BACKEND_REF="${BACKEND_REF:-staging-latest}"
if [ "$BACKEND_REF" != "checkout" ]; then
  SRC_DIR="${RUNNER_TEMP:-/tmp}/dharini-backend-src"
  # staging-latest is a MOVING tag (re-pointed on every staging build): force
  # the update, or an old local copy would silently build an old backend
  # BACKEND_REMOTE: "origin", or the team's repository URL when this runs in a fork
  REMOTE="${BACKEND_REMOTE:-origin}"
  git fetch --depth 1 --force "$REMOTE" "+refs/tags/${BACKEND_REF}:refs/tags/${BACKEND_REF}" 2>/dev/null \
    || git fetch --depth 1 "$REMOTE" "${BACKEND_REF}"
  rm -rf "$SRC_DIR"
  git worktree add --detach "$SRC_DIR" "${BACKEND_REF}" >/dev/null 2>&1 \
    || git worktree add --detach "$SRC_DIR" FETCH_HEAD
  export BACKEND_SRC="$SRC_DIR/backend"
  echo "Backend code: ${BACKEND_REF} ($(git -C "$SRC_DIR" rev-parse --short HEAD))"
else
  echo "Backend code: this checkout"
fi

( cd e2e-backend && docker compose -p dharini-e2e up -d --build )

echo "Waiting for the test backend on 127.0.0.1:4100 ..."
for i in $(seq 1 90); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4100/projects || true)
  if [ "$code" = "401" ]; then echo "Backend is up (after ~$((i * 5)) s)"; break; fi
  if [ "$i" = 90 ]; then
    echo "::error::Test backend did not come up within 7.5 min"
    ( cd e2e-backend && docker compose -p dharini-e2e logs --tail 200 backend ) || true
    exit 1
  fi
  sleep 5
done

node e2e-backend/seed.mjs
