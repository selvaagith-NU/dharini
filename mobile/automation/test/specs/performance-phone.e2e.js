import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, passProjectPickerIfShown, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { reopenApp, pickSiteOffline, shortVisitToReview, tapSubmit } from '../flows/offline.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import { byDesc } from '../support/ui.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../support/network.js';

// PHONE-SIDE PERFORMANCE (added 2026-12-01, TEST-STRATEGY §4.3).
// Run with NOTHING else busy on the Mac (no other emulator, browser builds,
// docker builds) - timings taken under CPU contention are meaningless.
// Timings as the collector feels them, measured from the action to the moment
// the next screen is usable, median of 3. Budgets are about twice what a
// field app should take, so emulator noise does not fail the run but a real
// slow-down does. Every timing goes to explore-output/perf/timings.csv so
// runs can be compared (baseline 1 Dec on Android 17 emulator).
//   P1 cold start -> Home usable            budget 8 s
//   P2 Visits tab -> list shown             budget 4 s
//   P3 Sites tab -> list shown              budget 4 s
//   P4 Add Visit -> site list shown         budget 4 s
//   P5 Submit (online) -> success screen    budget 8 s
//   P6 5 visits queued offline -> back online -> all on the server
//                                           budget 60 s
//   P7 the same screens with 100 more sites for this collector (data volume)
//                                           budget 2x the P2-P4 budgets
const OUT = './explore-output/perf';
const CSV = `${OUT}/timings.csv`;
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const stamp = () => Date.now().toString(36).toUpperCase();
const rows = [];

async function timed(fn, untilVisible) {
  const t0 = Date.now();
  await fn();
  await untilVisible.waitForExist({ timeout: 60000 });
  return Date.now() - t0;
}
function record(id, what, ms, budget) {
  rows.push(`${new Date().toISOString()},${id},"${what}",${ms},${budget}`);
  console.log(`[perf] ${id} ${what}: ${ms} ms (budget ${budget} ms)`);
}
async function threeTimes(id, what, budget, prepare, act, until) {
  const runs = [];
  for (let i = 0; i < 3; i++) {
    await prepare();
    runs.push(await timed(act, until()));
  }
  const m = median(runs);
  record(id, `${what} (median of ${runs.join('/')})`, m, budget);
  return m;
}
const homeTab = async () => { await HomePage.homeTab.click().catch(() => {}); await browser.pause(1500); };
// Home with its "Add Visit" button back on screen (before timing Add Visit)
const homeReady = async () => { await recoverToHome(); await readyOnHome(); }; // from Select Site (no tab bar) back to Home

describe('Performance on the phone - what the collector waits for', () => {
  before(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    if (!fs.existsSync(CSV)) fs.writeFileSync(CSV, 'when,id,what,ms,budget_ms\n');
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  after(() => { ensureOnline(); fs.appendFileSync(CSV, `${rows.join('\n')}\n`); });
  afterEach(async () => { ensureOnline(); await recoverToHome(); });

  it('P1 cold start -> Home usable within 8 s', async () => {
    const m = await threeTimes('P1', 'cold start to Home', 8000,
      async () => { await driver.terminateApp(APP_ID); await browser.pause(2000); },
      async () => { await driver.activateApp(APP_ID); await passProjectPickerIfShown().catch(() => {}); },
      () => HomePage.addVisitButton);
    expect(m).toBeLessThan(8000);
  });

  it('P2-P4 Visits tab, Sites tab and the Add Visit site list open within 4 s', async () => {
    await readyOnHome();
    const p2 = await threeTimes('P2', 'Visits tab', 4000, homeTab, () => HomePage.visitsTab.click(), () => byDesc('Your Visits'));
    const p3 = await threeTimes('P3', 'Sites tab', 4000, homeTab, () => HomePage.sitesTab.click(), () => SitesPage.heading);
    const p4 = await threeTimes('P4', 'Add Visit site list', 4000, homeReady, () => VisitFlow.openAddVisit(),
      () => $('//android.widget.EditText[@hint="Search sites by name..."]'));
    expect(Math.max(p2, p3, p4)).toBeLessThan(4000);
  });

  it('P5 Submit (online) -> success screen within 8 s', async () => {
    const site = await createSite({ name: uniqueName('Perf submit') });
    await reopenApp();
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await shortVisitToReview(`PF${stamp()}`);
    const btn = await $('~Submit Visit');
    await btn.waitForExist({ timeout: 60000 });
    const ms = await timed(() => btn.click(), byDesc('Deliver Samples to Lab'));
    record('P5', 'Submit to success screen', ms, 8000);
    expect(ms).toBeLessThan(8000);
  });

  it('P6 5 visits queued offline -> back online -> all on the server within 60 s', async () => {
    const jobs = [];
    for (let i = 0; i < 5; i++) jobs.push({ site: await createSite({ name: uniqueName(`Perf queue ${i}`) }), barcode: `PQ${i}${stamp()}` });
    await reopenApp();
    await goOffline();
    await waitForOfflineBanner();
    for (const j of jobs) {
      await pickSiteOffline(j.site.name);
      await shortVisitToReview(j.barcode);
      await tapSubmit();
      await recoverToHome();
    }
    const t0 = Date.now();
    await goOnline();
    const arrived = new Set();
    await browser.waitUntil(async () => {
      for (const j of jobs) {
        if (arrived.has(j.barcode)) continue;
        const vs = await siteVisits(j.site);
        if (vs.some((v) => (v.samples ?? []).some((s) => s.barcode === j.barcode))) arrived.add(j.barcode);
      }
      await driver.getOrientation().catch(() => {}); // keep the session alive
      return arrived.size === jobs.length;
    }, { timeout: 7 * 60000, interval: 3000, timeoutMsg: `only ${arrived.size}/5 queued visits reached the server within 7 min` });
    const ms = Date.now() - t0;
    record('P6', 'sync of 5 queued visits', ms, 60000);
    expect(ms).toBeLessThan(60000);
  });

  it('P7 data volume: with 100 more sites the lists still open within 8 s', async () => {
    // exactly 100 extra sites in total - earlier runs' sites count (each run used
    // to add 100 more, so the test changed its own conditions between runs)
    const have = Number(execFileSync('docker', ['exec', 'dharini-e2e-postgres', 'psql', '-U', 'postgres', '-d', 'dharini_e2e', '-tAc',
      "select count(*) from sites where name like 'Auto Perf volume%'"], { encoding: 'utf8' }).trim());
    for (let i = have; i < 100; i++) await createSite({ name: uniqueName(`Perf volume ${String(i).padStart(3, '0')}`) });
    console.log(`[perf] extra sites for the volume check: ${Math.max(have, 100)} (${Math.max(0, 100 - have)} added now)`);
    await reopenApp({ settle: 8000 }); // let the app download the larger lists
    const p2 = await threeTimes('P7', 'Visits tab with +100 sites', 8000, homeTab, () => HomePage.visitsTab.click(), () => byDesc('Your Visits'));
    const p3 = await threeTimes('P7', 'Sites tab with +100 sites', 8000, homeTab, () => HomePage.sitesTab.click(), () => SitesPage.heading);
    const p4 = await threeTimes('P7', 'Add Visit site list with +100 sites', 8000, homeReady, () => VisitFlow.openAddVisit(),
      () => $('//android.widget.EditText[@hint="Search sites by name..."]'));
    const cold = await threeTimes('P7', 'cold start with +100 sites', 16000,
      async () => { await driver.terminateApp(APP_ID); await browser.pause(2000); },
      async () => { await driver.activateApp(APP_ID); await passProjectPickerIfShown().catch(() => {}); },
      () => HomePage.addVisitButton);
    expect(Math.max(p2, p3, p4)).toBeLessThan(8000);
    expect(cold).toBeLessThan(16000);
  });
});
