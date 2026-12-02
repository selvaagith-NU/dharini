# Dharini mobile – automation suite

End-to-end tests for the Dharini Flutter app (Android). They use the app on an
emulator like a field collector would, and after every action check the
**server** (API) to prove the data was really saved.

- **What is covered and what it found:** [COVERAGE.md](COVERAGE.md)
- **Bug report for the dev team:** [docs/Dharini-Mobile-Bug-Report.pdf](docs/Dharini-Mobile-Bug-Report.pdf) (+ CSV)
- **Plain-language guide** (testing types, what to do when the app changes, Q&A):
  [docs/Dharini-Mobile-Test-Automation-Guide.pdf](docs/Dharini-Mobile-Test-Automation-Guide.pdf)

Stack: Appium 4 + UiAutomator2, WebdriverIO 10, Mocha, JavaScript (Node 22).

## How it fits together

```
test/specs/*.e2e.js  →  WebdriverIO  →  Appium (UiAutomator2)  →  emulator: staging APK
                                                                       │
                                     isolated test backend (Docker) ◄──┘  (10.0.2.2:4100)
        test/support/api.js + fixtures.js  ──►  same backend (127.0.0.1:4100) – create data, check results
```

- The APK is the **staging** build with its server address changed to the
  local test backend (`scripts/make-e2e-apk.sh`). The suite refuses to run an
  APK whose file name does not contain "staging".
- The backend is an **isolated** copy (Docker) built from the **same branch as
  the APK**. Login code is always `123456`. Tests never touch demo or live data.
- Each test creates its own data (sites named `Auto …`) through the API, so
  tests do not depend on each other. Before every run, old `Auto …` visits are
  closed (`e2e-backend/tidy-visits.mjs`) so the Visits tab stays clean.

## Set up from zero (Mac)

1. **Tools** (run them yourself): Node 22, Android Studio (SDK + an emulator),
   Docker Desktop, Appium 4 with the UiAutomator2 driver
   (`npm i -g appium && appium driver install uiautomator2`). For the CSV test
   also `brew install apktool`.
2. **Packages:** `cd mobile/automation && npm install`
3. **Config:** `cp .env.example .env` and set `TEST_OTP=123456`.
4. **Backend:** check out the APK's branch in a separate folder (currently
   `origin/staging`) and point `BACKEND_SRC` in `e2e-backend/.env` at its
   `backend/`. Then `npm run backend:up` and `npm run backend:seed`.
5. **APK:** `scripts/make-e2e-apk.sh "<staging apk>"` → `apps/dharini-staging-e2e.apk`.
   For the CSV test also `scripts/make-debuggable-apk.sh`.
6. **Run:** start the emulator, start `appium --address 127.0.0.1` in its own
   terminal, then `npm run test:smoke`.

## Running

| Command | What |
|---|---|
| `npm run test:smoke` | Quick check of a new build (app opens, login works) |
| `npm run test:login` · `test:sites` · `test:visits` | One area |
| `npm run test:profile` · `test:team` · `test:offline` · `test:frequency` | One area |
| `npm run test:csv` | CSV / Excel download check (needs the debuggable APK) |
| `npm run test:one ./test/specs/<file>` | One file (sanity check after a fix) |
| `npm test` | Everything (regression, several hours) |
| `npm run backend:tidy` | Close old test visits (also runs before every test run) |
| `npm run test:clean` / `test:clean:apply` | Show / delete test sites older than 6 h with their visits and samples, after a backup (the delete also runs before every test run; skip with `CLEAN=0`, change the window with `KEEP_HOURS`) |
| `npm run test:api` / `test:load` | API security + permission tests / server load test (no phone needed) |
| `npm run report:bugs` | Rebuild the bug report PDF + CSV from `docs/bugs.mjs` |

A failed test saves a screenshot to `screenshots/<test name>.png`.

**Keep in mind:** keep the Mac lid open and on the charger during long runs
(sleep freezes the emulator); restart the emulator (`adb reboot`, tap "Wait"
on "System UI isn't responding", wait 2 min) when it has run for many hours or
runs fail with "instrumentation process is not running".

## Layout

```
test/specs/        what to test – one file per area (login-, sites-, visit-, profile, team, offline)
test/pageobjects/  how to use each screen (labels, buttons) – update HERE when the UI changes
test/flows/        reusable journeys (login, a full visit, the Visits tab)
test/support/      helpers: ui (scroll, keyboard), api + fixtures (server data), network (offline)
e2e-backend/       docker-compose for the isolated backend, seed users, tidy step
scripts/           make the e2e / debuggable APKs
tools/             explorers: record real screens (labels, positions) before writing tests
docs/              bug report + guide (PDF) and their sources
```

## Writing a new test

1. If the screen is new, record it first with an explorer in `tools/`
   (screenshots + every label land in `explore-output/`).
2. Put the "how" in a page object, the journey in a flow, the "what" in a spec.
3. Create the data through `test/support/fixtures.js`, act in the app, then
   **check the server** (`siteVisits`, `findSite`, `findSampleByBarcode`, …).
4. An app bug keeps its test red on purpose: name it `KNOWN BUG Fxx: …`, add
   the finding to `COVERAGE.md` and `docs/bugs.mjs`.

## Users (seeded)

| User | Role | Notes |
|---|---|---|
| e2e-cadmin@example.com | collector-admin | manages the team |
| e2e-collector / collector2 / collector3@example.com | collector | collector2 is the main visit user |
| e2e-multi@example.com | collector | 3 projects in 2 workspaces |
| e2e-phone@example.com | collector | phone 9000000001; used for Profile edits |
| e2e-lockout@example.com | collector | only for the OTP lockout test |

## CI

Workflow: `.github/workflows/mobile-qa.yml` (repository root). It tests a
**commit** - backend code plus APK - in an isolated copy of the backend
(`scripts/ci-start-backend.sh`: throw-away secrets, fixed OTP, seed). It never
logs in to demo, staging or production, and needs no OTP bypass there: the demo
server is only where a commit gets deployed. The test backend runs the same
code with one test-only setting (fixed OTP on the LOCAL copy), so results carry
over to the deployed commit.

| What a developer does | What runs (automatically) | Code tested |
|---|---|---|
| Opens a PR touching `mobile/**` or `backend/**` | API gate + phone smoke (~25 min) | backend = the PR's code, app = current staging APK |
| Merges to `staging` | API gate | backend = the new staging commit (what is about to be deployed) |
| Runs "Mobile CI" and a `staging-v*` release is published | API gate + phone smoke | APK = THAT release, backend = the same tag |
| (every night, 02:00 IST) | API + full phone regression, run-alone field specs, load test | APK = `staging-latest`, backend = the same tag |
| (you) Actions → Mobile QA → Run workflow | smoke / regression / api-only | as the nightly |

- **A bug fix is verified by itself.** Tests named `KNOWN BUG Fxx` assert the
  CORRECT behaviour and stay red until the bug is fixed. They are left out of
  the gate (`--test-skip-pattern` / mocha `grep` + `invert`), so a red gate
  means something NEW broke. Every run's **summary page** lists the known-bug
  tests that now PASS (`scripts/ci-known-bugs-summary.sh`): those bugs are
  fixed - update `docs/bugs.mjs` and `COVERAGE.md`, turn the test into a normal
  one and close the Linear ticket.
- **Prerequisites.** The `release` and nightly triggers run the workflow file
  from the default branch; the `push` trigger runs it from `staging`. So the
  suite and workflow must be merged to BOTH branches (production, then synced to
  staging).
- **Phone tests on a PR use the current staging app**, because Mobile CI is
  started by hand. To test a PR's own app, add a Flutter build step (see
  `mobile-ci.yml`) and pass its APK to `scripts/make-e2e-apk.sh` (TODO in the
  workflow). Server-side findings are covered by the API job on every PR.
- **Emulator:** Android 14 (API 34) in CI, Android 17 (API 37) locally - two
  Android versions between them.
- **Run alone / not in CI** (`scripts/ci-run-e2e.sh`): `field-session-expiry`,
  `field-slow-network` and `field-clock` restart the backend or move the clock,
  so they run one by one after the regression; `field-upgrade` (needs the old
  APK) and `visit-download` (needs the debuggable APK) are local only for now.
- **Results:** screenshots, wdio / Appium / backend logs are uploaded as
  artifacts on every run (14 days).

## When developers push a new build (before CI is switched on)

The same idea as the CI table above, started by hand with three scripts. Everything runs on isolated copies on this Mac; nothing touches demo, staging or production.

| Step | Command (in mobile/automation) | Time |
|---|---|---|
| 1. What changed, and which tests it touches | `scripts/test-new-build.sh changes` | seconds |
| 2. Server side of the new commit: a SECOND test backend (port 4200) + the API tests, without touching the emulator | `scripts/test-new-build.sh api` | ~10 min |
| 3. Switch the main backend to the new commit and install the new APK (the developers publish it with "Mobile CI") | `scripts/test-new-build.sh phone` | ~10 min |
| 4. Phone tests: the touched specs first, then the whole suite | `caffeinate -i scripts/run-full-suite.sh after` | up to 4-5 h |
| 5. Before / after, test by test | `node scripts/compare-runs.mjs suite-results/before suite-results/after` | seconds |

Step 2 prints **GATE: PASS/FAIL** and a list of the known bugs that now pass (= fixed). Step 5 lists regressions (passed before, fail now), fixed known bugs and everything else that changed. Remove the second backend with `scripts/test-new-build.sh down`.
