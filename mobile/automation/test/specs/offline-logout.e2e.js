import HomePage from '../pageobjects/home.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard, readWholeScreen, scrollIntoView } from '../support/ui.js';
import { findSampleByBarcode } from '../support/api.js';
import { createSite, siteVisits, uniqueName, userId, EMULATOR_GPS } from '../support/fixtures.js';
import { DISEASE_LABEL, passProjectPickerIfShown, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../support/network.js';
import { openUpcomingCard } from '../flows/visits-tab.flow.js';

// P1 - LOG OUT while work is still only on the phone (added 2026-11-30).
//
// What the app does (hooks/auth.dart logout()): it tries to sync for up to
// 20 s, then logs out; whatever could not be sent STAYS QUEUED on the phone
// and is sent "next time anyone is online, regardless of who is logged in".
//
//  P1a  offline visit -> log out (still offline) -> back online -> SAME user
//       logs in -> the visit and its sample reach the server.
//  P1b  offline visit by collector A -> log out -> collector B logs in on the
//       same phone -> the visit is sent with B's login: it must still be
//       credited to A (the person who collected).
//  P1c  half-done visit (draft) by A -> log out -> B logs in -> B must NOT be
//       offered A's draft.
const A = 'e2e-collector2@example.com';
const B = 'e2e-collector3@example.com';
const PROJECT = 'E2E-001';
const SYNC_WAIT = 150000;

async function refreshAppCache() {
  await driver.terminateApp(APP_ID);
  await browser.pause(1500);
  await driver.activateApp(APP_ID);
  await passProjectPickerIfShown();
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
  await browser.pause(4000);
}

async function pickSiteOffline(name) {
  await VisitFlow.openAddVisit();
  const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
  await search.waitForExist({ timeout: 20000 });
  await search.click();
  await search.addValue(name);
  await closeKeyboard();
  await browser.pause(2000);
  await (await $$(`android=new UiSelector().descriptionStartsWith("${name}").clickable(true)`))[0].click();
  await (await $('~Select Existing Site')).click();
  await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
}

// Shortest visit from Add Visit Details: AI, one Air sample, submit.
async function shortVisit(barcode) {
  await VisitFlow.tickDisease(DISEASE_LABEL.AI);
  await VisitFlow.proceed();
  await VisitFlow.passGuidelines();
  await VisitFlow.chooseCollection('Environmental samples');
  await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
  await VisitFlow.addSamples('Air', 1);
  await VisitFlow.proceed();
  await VisitFlow.generateBarcodes([barcode]);
  await VisitFlow.saveAndContinue();
  await VisitFlow.reviewVisit();
  const btn = await $('~Submit Visit');
  await btn.waitForExist({ timeout: 15000 });
  await btn.click();
  await browser.pause(5000);
}

// Logout, waiting long enough for the app's 20 s "try to sync first" step.
// One tap only - a second tap would hit the Login screen.
async function logoutAndWait() {
  await HomePage.profileTab.click();
  await browser.pause(1500);
  const btn = await scrollIntoView(() => byDesc('Logout'), { label: 'the "Logout" button' });
  await btn.click();
  await $('~Send OTP').waitForDisplayed({ timeout: 45000, timeoutMsg: 'Logout did not reach the Login screen within 45 s' });
}

async function offlineVisitThenLogout(site, barcode) {
  await refreshAppCache();
  await goOffline();
  await waitForOfflineBanner();
  await pickSiteOffline(site.name);
  await shortVisit(barcode);
  await recoverToHome();
  expect(await findSampleByBarcode({ email: A, projectCode: PROJECT, barcode })).toBeUndefined();
  await logoutAndWait(); // still offline
  await browser.saveScreenshot('./screenshots/p1-logged-out-offline.png');
  await goOnline();
}

describe('P1 - logging out with work that is only on the phone', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
  });
  beforeEach(async () => {
    ensureOnline();
    await resetApp(); // a clean phone for each case (nothing queued from before)
    await loginAs({ email: A, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await readyOnHome();
  });
  afterEach(async () => {
    ensureOnline();
    await browser.pause(3000);
    await recoverToHome().catch(() => {});
  });
  after(() => ensureOnline());

  it('P1a: offline visit -> logout while offline -> SAME collector logs in again -> the visit and sample reach the server', async () => {
    const site = await createSite({ name: uniqueName('P1a'), collectors: [A] });
    const barcode = `PA${Date.now().toString(36).toUpperCase()}`;
    await offlineVisitThenLogout(site, barcode);
    await loginAs({ email: A, otp: process.env.TEST_OTP, projectCode: PROJECT });
    let sample;
    await browser.waitUntil(async () => (sample = await findSampleByBarcode({ email: A, projectCode: PROJECT, barcode })) !== undefined, {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: `Sample ${barcode} collected offline never reached the server after logging back in - LOST`,
    });
    const done = (await siteVisits(site, A)).find((v) => v.isCompleted);
    console.log(`[P1a] round ${done?.round} completed, visitedByIds=${JSON.stringify(done?.visitedByIds)}`);
    expect(done).toBeDefined();
  });

  it('P1b: offline visit by collector A -> logout -> collector B logs in -> the visit reaches the server credited to A (not B)', async () => {
    const site = await createSite({ name: uniqueName('P1b'), collectors: [A, B] });
    const barcode = `PB${Date.now().toString(36).toUpperCase()}`;
    await offlineVisitThenLogout(site, barcode);
    await loginAs({ email: B, otp: process.env.TEST_OTP, projectCode: PROJECT });
    let sample;
    await browser.waitUntil(async () => (sample = await findSampleByBarcode({ email: A, projectCode: PROJECT, barcode })) !== undefined, {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: `Sample ${barcode} collected offline by A never reached the server after B logged in - LOST`,
    });
    const done = (await siteVisits(site, A)).find((v) => v.isCompleted);
    const [idA, idB] = [await userId(A), await userId(B)];
    const by = done?.visitedByIds ?? [];
    console.log(`[P1b] visitedByIds=${JSON.stringify(by)} (A=${idA}, B=${idB}); sample createdBy=${JSON.stringify(sample.createdBy?.email ?? sample.createdBy ?? sample.collectedBy ?? null)}`);
    expect(by).toContain(idA);
    expect(by).not.toContain(idB);
  });

  it('KNOWN BUG F60 (P1c): a half-done visit (draft) by A is NOT offered to collector B after A logs out', async () => {
    const site = await createSite({ name: uniqueName('P1c'), collectors: [A, B] });
    await refreshAppCache();
    // A starts the visit and stops half-way (app closed = draft kept)
    await openUpcomingCard(site.name);
    await byDesc('Start Visit').click();
    await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
    await VisitFlow.tickDisease(DISEASE_LABEL.AI);
    await VisitFlow.proceed();
    await VisitFlow.passGuidelines();
    await driver.terminateApp(APP_ID);
    await browser.pause(1500);
    await driver.activateApp(APP_ID);
    await passProjectPickerIfShown();
    await readyOnHome();
    await logoutAndWait();
    // B logs in and opens the same site's visit
    await loginAs({ email: B, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await readyOnHome();
    await openUpcomingCard(site.name);
    await byDesc('Start Visit').click().catch(() => {});
    await browser.pause(3000);
    await browser.saveScreenshot('./screenshots/p1c-other-user-start-visit.png');
    const screen = await readWholeScreen({ maxSwipes: 2 });
    const offered = /Resume Visit Draft/i.test(screen);
    console.log(`[P1c] collector B is offered A's draft: ${offered}`);
    if (await byDesc('Start Fresh').isExisting().catch(() => false)) await byDesc('Start Fresh').click();
    expect(offered).toBe(false);
  });
});
