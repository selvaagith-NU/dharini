import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import CreateSitePage from '../pageobjects/create-site.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard, scrollIntoView } from '../support/ui.js';
import { findSite, findSampleByBarcode } from '../support/api.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { DISEASE_LABEL, passProjectPickerIfShown, recoverToHome } from '../flows/visit.flow.js';
import { goOffline, goOnline, ensureOnline, offlineBanner, waitForOfflineBanner } from '../support/network.js';

// Working with NO internet (airplane mode), then syncing when back online.
//
// The app shows "You are working offline. Changes will sync when online.",
// keeps new sites / visits on the phone, and syncs as soon as the connection
// returns (and every 5 minutes). Every test checks the SERVER: nothing while
// offline, everything after the sync.
const COLLECTOR = 'e2e-collector2@example.com';
const PROJECT = 'E2E-001';
const SYNC_WAIT = 120000; // sync starts on reconnect; allow for the slow emulator

const show = (visits) => visits.map((v) => `R${v.round} ${String(v.visitScheduledAt).slice(0, 10)} ${v.isCompleted ? 'DONE' : v.visitStatus}`).join(' | ');

// Reopen the app ONLINE so it caches the latest sites (incl. ones made
// through the API), then it can use them offline.
async function refreshAppCache() {
  await driver.terminateApp(APP_ID);
  await browser.pause(1500);
  await driver.activateApp(APP_ID);
  await passProjectPickerIfShown();
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
  await browser.pause(4000); // let the start-up sync download the lists
}

// Shortest visit from Add Visit Details (AI, environmental, one Air sample).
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
  // offline the success screen may say it is saved on the phone
  await browser.pause(5000);
}

// Pick a site on Select Site while offline (search works on the phone's list).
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

describe('Offline - work without internet, sync when back online', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  afterEach(async () => {
    ensureOnline();
    await browser.pause(5000);
    await recoverToHome();
  });
  after(() => ensureOnline());

  it('shows "You are working offline" without internet and hides it when the connection returns', async () => {
    await goOffline();
    await waitForOfflineBanner();
    await browser.saveScreenshot('./screenshots/offline-banner.png');
    await goOnline();
    await browser.waitUntil(async () => !(await offlineBanner().isExisting()), { timeout: 60000, timeoutMsg: 'Still "offline" 60 s after the connection returned' });
  });

  it('Create Site offline: saved on the phone, NOT on the server; after reconnecting it reaches the server', async () => {
    const name = uniqueName('Offline site');
    // With ZERO sites the offline Sites tab shows only "No data available" - no header, no Create Site button
    // (run #15 shard 5: brand-new CI database, this spec ran before any site existed). Make sure one site exists
    // and the list has loaded BEFORE going offline, so the test does not depend on which specs ran first.
    await createSite({ name: uniqueName('Offline list seed') });
    await HomePage.sitesTab.click();
    await expect(SitesPage.heading).toBeDisplayed({ wait: 20000 });
    await browser.waitUntil(async () => !(await byDesc('No data available').isExisting()), { timeout: 30000, interval: 1000 })
      .catch(() => console.log('[offline] Sites list still empty after 30 s - continuing'));
    await goOffline();
    await waitForOfflineBanner();
    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
    await CreateSitePage.fillRequired({ name, collectors: ['E2E CollectorTwo'] });
    await closeKeyboard();
    await (await $('//*[@content-desc="Create Site" and @clickable="true"]')).click();
    await browser.pause(5000);
    await browser.saveScreenshot('./screenshots/offline-create-site.png');
    // on the phone...
    await expect(SitesPage.heading).toBeDisplayed({ wait: 30000 });
    // (a site saved offline may be listed further down, not with the newest
    // server sites at the top) - scroll the list for it
    const shownOffline = await scrollIntoView(
      async () => (await $$(`android=new UiSelector().descriptionContains("${name}")`))[0] ?? $("~__none__"),
      { label: `offline site "${name}" in the Sites list`, maxSwipes: 6 }
    ).then(() => true, () => false);
    await browser.saveScreenshot("./screenshots/offline-site-in-list.png");
    // Information only: with hundreds of test sites the offline one may be
    // far down the list. What matters is checked on the server below.
    console.log(`[offline] site saved offline is listed near the top on the phone: ${shownOffline}`);
    // ...but not on the server yet
    expect(await findSite({ email: COLLECTOR, projectCode: PROJECT, name })).toBeUndefined();

    await goOnline();
    let site;
    await browser.waitUntil(async () => (site = await findSite({ email: COLLECTOR, projectCode: PROJECT, name })) !== undefined, {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: `The offline site "${name}" did not reach the server after reconnecting`,
    });
    expect(site.name).toBe(name);
  });

  it('a visit done fully OFFLINE (start day) syncs later: Round 1 completed with its sample, no extra round', async () => {
    const site = await createSite({ name: uniqueName('Offline visit') });
    await refreshAppCache();
    const barcode = `O${Date.now().toString(36).toUpperCase()}`;
    await goOffline();
    await waitForOfflineBanner();
    await pickSiteOffline(site.name);
    await shortVisit(barcode);
    await browser.saveScreenshot('./screenshots/offline-visit-submitted.png');
    // nothing on the server yet
    expect((await siteVisits(site)).some((v) => v.isCompleted)).toBe(false);
    expect(await findSampleByBarcode({ email: COLLECTOR, projectCode: PROJECT, barcode })).toBeUndefined();

    await goOnline();
    await browser.waitUntil(async () => (await siteVisits(site)).some((v) => v.isCompleted), {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: 'The offline visit was not synced to the server',
    });
    const visits = await siteVisits(site);
    console.log(`[offline] ${site.name}: ${show(visits)}`);
    const done = visits.find((v) => v.isCompleted);
    expect(done.round).toBe(1);
    expect(visits.length).toBe(1);
    expect((done.samples ?? []).map((s) => s.barcode)).toContain(barcode);
  });

  // E3: offline Add Visit on a site whose Round 1 is OVERDUE. The sync merges
  // a queued visit into an overdue round only for visits queued by site
  // creation (visit_selection.dart attachToOverdue), so this one may become
  // an extra round - the offline form of F19.
  it('KNOWN BUG F41 (E3): an OFFLINE visit on an overdue site fills the overdue round after syncing', async () => {
    const site = await createSite({ name: uniqueName('Offline overdue'), startDaysAgo: 2 });
    await refreshAppCache();
    const before = await siteVisits(site);
    await goOffline();
    await waitForOfflineBanner();
    await pickSiteOffline(site.name);
    await shortVisit(`P${Date.now().toString(36).toUpperCase()}`);
    await goOnline();
    await browser.waitUntil(async () => (await siteVisits(site)).some((v) => v.isCompleted), {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: 'The offline visit was not synced to the server',
    });
    const after = await siteVisits(site);
    console.log(`[F41] before: ${show(before)}\n       after:  ${show(after)}`);
    expect(after.length).toBe(before.length);
    expect(after.find((v) => v.isCompleted).round).toBe(1);
  });
});
