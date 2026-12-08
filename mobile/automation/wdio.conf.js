import path from 'node:path';
import fs from 'node:fs';

// Load TEST_EMAIL / TEST_OTP from the git-ignored .env file (built into Node 22).
// Worker processes inherit these values.
if (fs.existsSync('./.env')) {
  process.loadEnvFile('./.env');
}

// Which app file to test. Defaults to the "e2e" build kept in ./apps: the
// staging app with its server address changed to the local test backend
// (http://10.0.2.2:4100/, see e2e-backend/). Override with APP_PATH=...
// DEMO=1 = the assisted, READ-ONLY check of the real demo app: the ORIGINAL
// staging APK (its server is https://api.demo.dharini.artpark.ai/), the app's
// data is KEPT (the tester logs in by hand first) and nothing is created or
// changed (test/specs/demo-readonly.e2e.js, scripts/demo-assisted.sh).
const DEMO = process.env.DEMO === '1';
const APP_PATH = path.resolve(process.env.APP_PATH || (DEMO ? './apps/dharini-staging.apk' : './apps/dharini-staging-e2e.apk'));

// Safety guard: tests create real data (sites, visits, samples), so they must
// only ever run against a STAGING build. Refuse anything not named "staging".
if (!path.basename(APP_PATH).toLowerCase().includes('staging')) {
  throw new Error(
    `Refusing to run: "${path.basename(APP_PATH)}" is not a staging build. ` +
      'Rename the file to include "staging" only if you are sure it points to the demo server.'
  );
}
if (!fs.existsSync(APP_PATH)) {
  throw new Error(`APK not found at ${APP_PATH}. Copy the staging APK into mobile/automation/apps/.`);
}

export const config = {
  // --- Where Appium is running (the server we started in its own terminal tab) ---
  runner: 'local',
  hostname: '127.0.0.1',
  port: 4723,
  path: '/',

  // --- Which tests to run ---
  specs: ['./test/specs/**/*.e2e.js'],
  maxInstances: 1, // one emulator, so one test file at a time

  // --- Which device and app (same ideas as the Inspector capabilities) ---
  capabilities: [
    {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:deviceName': 'emulator-5554',
      'appium:app': APP_PATH, // Appium installs this file
      'appium:noReset': DEMO, // normal runs: fresh app data; DEMO=1: keep the login the tester made
      // Grant location/camera up front so Android's permission pop-ups (which
      // Appium cannot see inside) never block the tests.
      'appium:autoGrantPermissions': true,
      // Field-condition tests wait up to 7 min for the app's own retry (offline
      // / bad line / late sync) while only polling the SERVER; with the old
      // 240 s the Appium session was closed mid-wait (FC-6a, 1 Dec).
      'appium:newCommandTimeout': 900,
      // A slow CI emulator (software graphics) needs longer to start the phone driver, and its UI is rarely idle:
      // do not wait for the "idle" state before every command (a source of "timed out waiting for the root AccessibilityNodeInfo").
      'appium:uiautomator2ServerLaunchTimeout': 180000,
      'appium:uiautomator2ServerInstallTimeout': 180000,
      'appium:adbExecTimeout': 90000,
      'appium:androidInstallTimeout': 240000,
      'appium:settings[waitForIdleTimeout]': 0,
    },
  ],

  // --- Test framework and output ---
  framework: 'mocha',
  reporters: ['spec'],
  mochaOpts: {
    ui: 'bdd', // describe / it
    // Per test. Generous because a first login syncs a lot of data (up to
    // ~2.5 min on a cold emulator), and a full "Both" visit filling every
    // field (or a two-round visit test) takes 6-12 min on the emulator.
    timeout: 900000,
  },

  logLevel: 'warn',
  waitforTimeout: 15000, // how long $() waits for an element to appear
  connectionRetryCount: 2,
  // On CI only: a spec file that fails is run once more with a FRESH session (a driver crash on a slow emulator
  // must not fail every later test). Locally nothing is retried, so a real failure is never hidden.
  specFileRetries: process.env.CI ? 1 : 0,
  specFileRetriesDelay: 70, // seconds: longer than the login limiter's one-minute window

  // Before the run, in the isolated test database only:
  // 1. delete test sites ("Auto ...") older than KEEP_HOURS (default 6) with
  //    their visits and samples, after a backup (e2e-backend/clean-test-data.mjs,
  //    TD-1). Skipped with CLEAN=0.
  // 2. close the remaining old test sites' open visits, so the Visits tab only
  //    shows this run's visits (e2e-backend/tidy-visits.mjs). Skipped with TIDY=0.
  onPrepare: async function () {
    if (DEMO) return; // demo check: nothing local to clean, and nothing may be touched
    if (process.env.CLEAN !== '0') {
      try {
        const { cleanTestData } = await import('./e2e-backend/clean-test-data.mjs');
        cleanTestData({ apply: true });
      } catch (e) {
        console.log(`[clean] skipped: ${e.message.split('\n')[0]}`);
      }
    }
    if (process.env.TIDY === '0') return;
    try {
      const { tidyVisits } = await import('./e2e-backend/tidy-visits.mjs');
      tidyVisits();
    } catch (e) {
      console.log(`[tidy] skipped: ${e.message.split('\n')[0]}`);
    }
  },

  // Before every spec file (before Appium connects): make sure the emulator
  // is healthy - booted, no "isn't responding" dialog, not overloaded,
  // online, normal screen size. Skipped with HEALTH=0.
  beforeSession: async function () {
    if (process.env.HEALTH === '0') return;
    const { checkDevice } = await import('./test/support/device-health.mjs');
    checkDevice();
  },

  // After every test: if it failed, save a screenshot so we can see why.
  afterTest: async function (test, context, { passed }) {
    if (!passed) {
      fs.mkdirSync('./screenshots', { recursive: true });
      const name = test.title.replace(/[^a-z0-9]+/gi, '_');
      await browser.saveScreenshot(`./screenshots/${name}.png`);
    }
  },
};
