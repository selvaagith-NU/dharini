import { execFileSync } from 'node:child_process';
import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { reopenApp, pickSiteOffline, shortVisitToReview, tapSubmit } from '../flows/offline.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import HomePage from '../pageobjects/home.page.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../support/network.js';

// FC-6 FIELD CONDITION: TIME (added 2026-12-01, TEST-STRATEGY §4.2).
//
//   FC-6a a visit done OFFLINE and synced later keeps the time it was really
//         done (KNOWN BUG F70 - the server stamps its own receive time)
//   FC-6b the phone's clock is 3 days AHEAD  -> the app still works, the visit
//         is saved once with the real date
//   FC-6c the phone's clock is 2 days BEHIND -> same
// The phone clock is set with "cmd alarm set-time" (no root needed) after
// switching automatic time off; afterwards automatic time is switched on again.
// Server-side date rules (00:30 IST visits, F71) are in test/api/time.api.mjs.
const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], { encoding: 'utf8' });
const DAY = 86400000;
const OFFLINE_MINUTES = 6;
const stamp = () => Date.now().toString(36).toUpperCase();

function setPhoneClock(offsetMs) {
  adb('shell', 'settings', 'put', 'global', 'auto_time', '0');
  adb('shell', 'cmd', 'alarm', 'set-time', String(Date.now() + offsetMs));
  console.log(`[clock] phone now: ${adb('shell', 'date').trim()}`);
}
function restorePhoneClock() {
  adb('shell', 'cmd', 'alarm', 'set-time', String(Date.now()));
  adb('shell', 'settings', 'put', 'global', 'auto_time', '1');
  console.log(`[clock] restored: ${adb('shell', 'date').trim()}`);
}

async function onlineVisit(site, barcode) {
  await reopenApp();
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await shortVisitToReview(barcode);
  await tapSubmit();
}
async function savedOnce(site, barcode) {
  let vs = [];
  await browser.waitUntil(async () => (vs = await siteVisits(site)).some((v) => (v.samples ?? []).some((s) => s.barcode === barcode)), {
    timeout: 150000, interval: 5000, timeoutMsg: `visit ${barcode} never reached the server`,
  });
  await browser.pause(10000);
  vs = await siteVisits(site);
  const copies = vs.flatMap((v) => (v.samples ?? []).filter((s) => s.barcode === barcode));
  const done = vs.find((v) => v.isCompleted);
  return { copies: copies.length, rounds: vs.filter((v) => v.isCompleted).length, visitedAt: done?.visitedAt, collectedAt: copies[0]?.collectedAt };
}

describe('FC-6 Field condition - time: late sync and a wrong phone clock', () => {
  before(async () => {
    ensureOnline();
    adb('shell', 'settings', 'put', 'global', 'auto_time', '1'); // real time (no clock jump during login)
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(async () => { ensureOnline(); await readyOnHome(); });
  afterEach(async () => { restorePhoneClock(); ensureOnline(); await recoverToHome(); });
  after(() => { restorePhoneClock(); ensureOnline(); });

  it(`KNOWN BUG F70: FC-6a a visit done OFFLINE and synced ${OFFLINE_MINUTES} min later keeps the time it was really done`, async () => {
    const site = await createSite({ name: uniqueName('Late sync') });
    const barcode = `LS${stamp()}`;
    await reopenApp();
    await goOffline();
    await waitForOfflineBanner();
    await pickSiteOffline(site.name);
    await shortVisitToReview(barcode);
    const doneAt = Date.now();
    await tapSubmit();
    await recoverToHome();
    console.log(`[fc6a] submitted offline at ${new Date(doneAt).toISOString()} - staying offline ${OFFLINE_MINUTES} min (in the field: hours or days)`);
    // wait, but keep the Appium session alive (it closes after 240 s without
    // a command - wdio.conf newCommandTimeout)
    for (const end = Date.now() + OFFLINE_MINUTES * 60000; Date.now() < end;) {
      await browser.pause(30000);
      await driver.getOrientation().catch(() => {});
    }
    await goOnline();
    const syncAt = Date.now();
    const s = await savedOnce(site, barcode);
    const minOff = (iso) => Math.round((new Date(iso).getTime() - doneAt) / 60000);
    console.log(`[fc6a] done ${new Date(doneAt).toISOString()}, back online ${new Date(syncAt).toISOString()} | server visitedAt ${s.visitedAt} (${minOff(s.visitedAt)} min after it was done), sample collectedAt ${s.collectedAt} (${minOff(s.collectedAt)} min after)`);
    expect(s.copies).toBe(1);
    expect(Math.abs(minOff(s.visitedAt))).toBeLessThan(2); // the real time, not the sync time
    expect(Math.abs(minOff(s.collectedAt))).toBeLessThan(2);
  });

  for (const [label, offset] of [['3 days AHEAD', 3 * DAY], ['2 days BEHIND', -2 * DAY]]) {
    it(`FC-6${offset > 0 ? 'b' : 'c'}: the phone clock is ${label} -> the app still works and the visit is saved once with the real date`, async () => {
      const site = await createSite({ name: uniqueName(`Clock ${offset > 0 ? 'ahead' : 'behind'}`) });
      const barcode = `CK${stamp()}`;
      setPhoneClock(offset);
      await reopenApp();
      const loggedIn = await HomePage.addVisitButton.isExisting();
      await browser.saveScreenshot(`./screenshots/fc6-clock-${offset > 0 ? 'ahead' : 'behind'}-home.png`);
      console.log(`[fc6] clock ${label}: still logged in on Home = ${loggedIn}`);
      expect(loggedIn).toBe(true);
      await onlineVisit(site, barcode);
      await browser.saveScreenshot(`./screenshots/fc6-clock-${offset > 0 ? 'ahead' : 'behind'}-submitted.png`);
      const s = await savedOnce(site, barcode);
      const hoursOff = Math.abs(new Date(s.visitedAt).getTime() - Date.now()) / 3600000;
      console.log(`[fc6] clock ${label}: saved ${s.copies}x, rounds ${s.rounds}, server visitedAt ${s.visitedAt} (${hoursOff.toFixed(1)} h from the real time)`);
      expect(s.copies).toBe(1);
      expect(s.rounds).toBe(1);
      expect(hoursOff).toBeLessThan(1);
    });
  }
});
