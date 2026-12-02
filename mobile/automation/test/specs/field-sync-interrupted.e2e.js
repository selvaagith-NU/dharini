import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, passProjectPickerIfShown, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { reopenApp, pickSiteOffline, shortVisitToReview, tapSubmit } from '../flows/offline.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { byDesc, readWholeScreen } from '../support/ui.js';
import { openUpcomingCard } from '../flows/visits-tab.flow.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../support/network.js';

// FC-3 FIELD CONDITION: the upload is INTERRUPTED (added 2026-12-01,
// TEST-STRATEGY §4.2, risk R-A data loss / R-B duplicates).
//
// In the field the app is swiped away, the phone dies, or the signal drops in
// the middle of sending a visit. Whatever happens, in the end the server must
// have the round completed ONCE and the sample ONCE - never lost, never twice
// (the server is built for re-sent submissions: visits.service submitVisit).
const SYNC_WAIT = 150000;
const stamp = () => Date.now().toString(36).toUpperCase();

async function killApp() {
  await driver.terminateApp(APP_ID).catch(() => {});
}
async function startApp() {
  await driver.activateApp(APP_ID);
  await passProjectPickerIfShown().catch(() => {});
}

// In the end: one completed round, the barcode exactly once on the server.
async function expectOnceAndOnlyOnce(site, barcode, tag) {
  let vs = [];
  await browser.waitUntil(async () => {
    vs = await siteVisits(site);
    return vs.some((v) => (v.samples ?? []).some((s) => s.barcode === barcode));
  }, { timeout: SYNC_WAIT, interval: 5000, timeoutMsg: `[${tag}] sample ${barcode} never reached the server - LOST` });
  await browser.pause(15000); // give a possible second (duplicate) upload time to land
  vs = await siteVisits(site);
  const copies = vs.flatMap((v) => (v.samples ?? []).filter((s) => s.barcode === barcode).map(() => v.round));
  const done = vs.filter((v) => v.isCompleted);
  console.log(`[${tag}] completed rounds: ${done.map((v) => v.round).join(', ') || 'none'}; sample ${barcode} found ${copies.length}x (rounds ${copies.join(', ')})`);
  expect(copies.length).toBe(1);
  expect(done.length).toBe(1);
}

describe('FC-3 Field condition - the upload is interrupted', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(async () => { ensureOnline(); await readyOnHome(); });
  afterEach(async () => { ensureOnline(); await recoverToHome(); });
  after(() => ensureOnline());

  // FC-3a: offline visit, back online, app killed while it syncs
  for (const seconds of [1, 3, 6]) {
    it(`FC-3a: offline visit, back online, app KILLED ${seconds}s into the sync -> reopened -> once, not lost`, async () => {
      const site = await createSite({ name: uniqueName(`Kill sync ${seconds}s`) });
      const barcode = `K${seconds}${stamp()}`;
      await reopenApp();
      await goOffline();
      await waitForOfflineBanner();
      await pickSiteOffline(site.name);
      await shortVisitToReview(barcode);
      await tapSubmit();
      await recoverToHome();
      await goOnline(); // the sync starts now…
      await browser.pause(seconds * 1000);
      await killApp(); // …and the app dies in the middle
      await browser.pause(3000);
      await startApp();
      await expectOnceAndOnlyOnce(site, barcode, `fc3a-${seconds}s`);
    });
  }

  it('FC-3b: online Submit, the signal DROPS the moment Submit is tapped -> back online -> once, not lost', async () => {
    const site = await createSite({ name: uniqueName('Drop on submit') });
    const barcode = `DS${stamp()}`;
    await reopenApp();
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await shortVisitToReview(barcode);
    const btn = await $('~Submit Visit');
    await btn.waitForExist({ timeout: 60000 });
    await btn.click();
    await goOffline(); // signal gone mid-request
    await browser.pause(8000);
    await browser.saveScreenshot('./screenshots/fc3b-after-drop.png');
    await goOnline();
    await expectOnceAndOnlyOnce(site, barcode, 'fc3b');
  });

  // Verified by hand 1 Dec: killed right after the tap, the Submit is not
  // saved yet - the visit stays a DRAFT, its card shows "In Progress", and
  // Resume opens the Review with everything kept. Submitting then sends it
  // once. (The app does not claim it was sent - correct.)
  it('FC-3c: online Submit, the app is KILLED right after tapping Submit -> sent once, or kept as a draft that resumes with everything', async () => {
    const site = await createSite({ name: uniqueName('Kill on submit') });
    const barcode = `KS${stamp()}`;
    await reopenApp();
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await shortVisitToReview(barcode);
    const btn = await $('~Submit Visit');
    await btn.waitForExist({ timeout: 60000 });
    await btn.click();
    await browser.pause(300);
    await killApp(); // phone dies / app swiped away mid-request
    await browser.pause(3000);
    await startApp();
    await browser.pause(60000); // time for a queued submission to go out
    const sent = (await siteVisits(site)).some((v) => (v.samples ?? []).some((x) => x.barcode === barcode));
    console.log(`[fc3c] sent on its own after reopening: ${sent}`);
    if (!sent) {
      // not sent: the work must still be on the phone as a resumable draft
      await readyOnHome();
      await openUpcomingCard(site.name);
      const resume = await byDesc('Resume').isExisting().catch(() => false);
      console.log(`[fc3c] "Resume Visit Draft?" offered: ${resume}`);
      expect(resume).toBe(true);
      await byDesc('Resume').click();
      await byDesc('Visit Details').waitForExist({ timeout: 20000 });
      const review = await readWholeScreen();
      console.log(`[fc3c] resumed Review still has the sample ${barcode}: ${review.includes(barcode)}`);
      expect(review).toContain(barcode);
      await tapSubmit();
    }
    await expectOnceAndOnlyOnce(site, barcode, 'fc3c');
  });
});
