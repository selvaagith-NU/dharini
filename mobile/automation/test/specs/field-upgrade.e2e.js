import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import CreateSitePage from '../pageobjects/create-site.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { loginAs } from '../flows/login.flow.js';
import { APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard } from '../support/ui.js';
import { findSite } from '../support/api.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, DISEASE_LABEL, passProjectPickerIfShown } from '../flows/visit.flow.js';
import { reopenApp, pickSiteOffline, shortVisitToReview, tapSubmit } from '../flows/offline.flow.js';
import { openUpcomingCard } from '../flows/visits-tab.flow.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../support/network.js';

// FC-4 FIELD CONDITION: the app is UPDATED while work is still on the phone
// (added 2026-12-01, TEST-STRATEGY §4.2, risk R-A data loss).
//
// A REAL update: the staging build of 20 Nov (v0.2.9, versionCode 3) is
// installed first, work is left on the phone, then the 27 Nov build
// (v0.2.10, versionCode 4) is installed OVER it - same signing key, so app
// data is kept, exactly like a Play Store update. Both builds talk to the
// isolated test backend.
//
//   1. v0.2.9, OFFLINE: a complete visit (queued), a new site (queued), a
//      half-done visit (draft)
//   2. update to v0.2.10 while still offline -> still logged in?
//   3. online -> queued visit and site reach the server, once
//   4. the old draft is offered and can be finished
// adb only installs files ending in .apk - the old build is kept as .apk.bak,
// so it is copied to a .apk next to it first.
const OLD_APK_BAK = path.resolve('apps/dharini-staging-e2e-2026-11-20.apk.bak');
const OLD_APK = path.resolve('apps/dharini-staging-e2e-2026-11-20-old.apk');
if (!fs.existsSync(OLD_APK)) fs.copyFileSync(OLD_APK_BAK, OLD_APK);
const NEW_APK = path.resolve(process.env.APP_PATH || 'apps/dharini-staging-e2e.apk');
const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], { encoding: 'utf8', timeout: 180000 });
const versionName = () => (adb('shell', 'dumpsys', 'package', APP_ID).match(/versionName=(\S+)/) ?? [])[1];
const grantAll = () => ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'CAMERA'].forEach((p) => { try { adb('shell', 'pm', 'grant', APP_ID, `android.permission.${p}`); } catch { /* ignore */ } });
const SYNC_WAIT = 150000;
const stamp = () => Date.now().toString(36).toUpperCase();

const s = {}; // what step 1 left on the phone, for the later steps
function need(key) {
  if (!s[key]) throw new Error(`Step 1 did not finish (${key} missing) - see the first test`);
  return s[key];
}

describe('FC-4 Field condition - app UPDATED with unsynced work on the phone (v0.2.9 -> v0.2.10)', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    // start from the OLD version, fresh
    try { adb('uninstall', APP_ID); } catch { /* not installed */ }
    adb('install', OLD_APK);
    grantAll();
    console.log(`[fc4] installed ${versionName()} (old)`);
    await driver.activateApp(APP_ID);
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  after(async () => {
    ensureOnline();
    // leave the phone on the current build for the next specs
    try { adb('install', '-r', NEW_APK); grantAll(); } catch (e) { console.log(`[fc4] reinstall: ${e.message.slice(0, 120)}`); }
  });

  it('1. on v0.2.9 OFFLINE: a complete visit, a new site and a half-done visit are left on the phone', async () => {
    s.visitSite = await createSite({ name: uniqueName('Upgrade visit') });
    s.draftSite = await createSite({ name: uniqueName('Upgrade draft') });
    s.barcode = `UP${stamp()}`;
    s.newSiteName = uniqueName('Upgrade new site');
    await reopenApp();
    await goOffline();
    await waitForOfflineBanner();
    // a complete visit, queued
    await pickSiteOffline(s.visitSite.name);
    await shortVisitToReview(s.barcode);
    await tapSubmit();
    await browser.saveScreenshot('./screenshots/fc4-old-visit-queued.png');
    s.visitQueued = true;
    // leave the "Visit saved successfully" screen (it has no tab bar)
    const back = await $('~Back to Home');
    if (await back.isExisting().catch(() => false)) await back.click();
    await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
    // a new site, queued
    await HomePage.homeTab.click().catch(() => {});
    await HomePage.sitesTab.click();
    await expect(SitesPage.heading).toBeDisplayed({ wait: 20000 });
    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
    await CreateSitePage.fillRequired({ name: s.newSiteName, collectors: ['E2E CollectorTwo'] });
    await closeKeyboard();
    await (await $('//*[@content-desc="Create Site" and @clickable="true"]')).click();
    await browser.pause(5000);
    s.siteQueued = true;
    // a half-done visit (draft): disease ticked, then the app is closed
    await HomePage.homeTab.click().catch(() => {});
    await pickSiteOffline(s.draftSite.name);
    await VisitFlow.tickDisease(DISEASE_LABEL.AI);
    await VisitFlow.proceed();
    await VisitFlow.passGuidelines();
    await driver.terminateApp(APP_ID);
    s.draftLeft = true;
    console.log(`[fc4] left on the phone (v0.2.9, offline): visit ${s.barcode} at "${s.visitSite.name}", new site "${s.newSiteName}", draft at "${s.draftSite.name}"`);
  });

  it('2. update to v0.2.10 while still OFFLINE -> the app opens and the collector is still logged in', async () => {
    need('draftLeft');
    adb('install', '-r', NEW_APK); // the update - app data kept
    grantAll();
    const v = versionName();
    console.log(`[fc4] after the update: ${v}`);
    expect(v).toBe('0.2.10');
    await driver.activateApp(APP_ID);
    await passProjectPickerIfShown().catch(() => {});
    await browser.pause(5000);
    await browser.saveScreenshot('./screenshots/fc4-after-update-offline.png');
    const onLogin = await $('~Send OTP').isExisting().catch(() => false);
    const onHome = await HomePage.addVisitButton.isExisting().catch(() => false);
    console.log(`[fc4] after the update (offline): Home shown = ${onHome}; Login screen = ${onLogin}`);
    s.updated = true;
    expect(onLogin).toBe(false); // an update must not log the collector out (they may be offline for days)
  });

  it('3. back ONLINE -> the visit queued on v0.2.9 and the new site reach the server, once', async () => {
    need('updated');
    await goOnline();
    if (await $('~Send OTP').isExisting().catch(() => false)) {
      console.log('[fc4] the update logged the collector out - logging in again');
      await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    }
    let vs = [];
    await browser.waitUntil(async () => (vs = await siteVisits(s.visitSite)).some((v) => (v.samples ?? []).some((x) => x.barcode === s.barcode)), {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: `visit ${s.barcode} queued on v0.2.9 never reached the server after the update - LOST`,
    });
    await browser.pause(10000);
    vs = await siteVisits(s.visitSite);
    const copies = vs.flatMap((v) => (v.samples ?? []).filter((x) => x.barcode === s.barcode));
    console.log(`[fc4] visit: rounds completed ${vs.filter((v) => v.isCompleted).map((v) => v.round).join(', ')}; sample found ${copies.length}x`);
    expect(copies.length).toBe(1);
    expect(vs.filter((v) => v.isCompleted).length).toBe(1);
    let site;
    await browser.waitUntil(async () => (site = await findSite({ email: COLLECTOR, projectCode: PROJECT, name: s.newSiteName })) !== undefined, {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: `site "${s.newSiteName}" created offline on v0.2.9 never reached the server after the update - LOST`,
    });
    console.log(`[fc4] new site on the server: ${site.name}`);
  });

  // The draft was made OFFLINE. Verified 1 Dec (tools/explore-draft-kept):
  // a visit started offline is never offered for resume - with or without an
  // update - so this fails because of F64, not because of the update.
  it('4. KNOWN BUG F64: the half-done visit (started offline on v0.2.9) is offered after the update and can be finished', async () => {
    need('updated');
    await reopenApp();
    // when a draft exists the dialog opens BY ITSELF on top of Collection
    // Details - look before tapping anything (Start Visit would start fresh)
    await openUpcomingCard(s.draftSite.name);
    await browser.pause(3000);
    let offered = await byDesc('Resume Visit Draft?').isExisting().catch(() => false);
    if (!offered) {
      await byDesc('Start Visit').click().catch(() => {});
      await browser.pause(3000);
      offered = await byDesc('Resume Visit Draft?').isExisting().catch(() => false);
    }
    await browser.saveScreenshot('./screenshots/fc4-old-draft-after-update.png');
    console.log(`[fc4] draft from v0.2.9 offered after the update: ${offered}`);
    expect(offered).toBe(true);
    await byDesc('Resume').click();
    await browser.pause(3000);
    // finish it: the draft had the disease ticked and guidelines passed
    const barcode = `UD${stamp()}`;
    await VisitFlow.chooseCollection('Environmental samples').catch(() => {});
    await byDesc('Select types and enter count per type').waitForExist({ timeout: 20000 });
    await VisitFlow.addSamples('Air', 1);
    await VisitFlow.proceed();
    await VisitFlow.generateBarcodes([barcode]);
    await VisitFlow.saveAndContinue();
    await VisitFlow.reviewVisit();
    await tapSubmit();
    await browser.waitUntil(async () => (await siteVisits(s.draftSite)).some((v) => (v.samples ?? []).some((x) => x.barcode === barcode)), {
      timeout: SYNC_WAIT, interval: 5000, timeoutMsg: 'the visit resumed from the old draft never reached the server',
    });
  });
});
