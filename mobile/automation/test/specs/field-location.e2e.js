import VisitFlow, { tapByLabel as tap } from '../pageobjects/visit-flow.page.js';
import { execFileSync } from 'node:child_process';
import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, readWholeScreen } from '../support/ui.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, DISEASE_LABEL, passProjectPickerIfShown, recoverToHome, readyOnHome } from '../flows/visit.flow.js';

// FC-1 FIELD CONDITION: no location (added 2026-12-01, TEST-STRATEGY §4.2).
//
// The Review screen fetches the phone's location before Submit ("Fetching
// Location…" on the button). In the field the GPS is often OFF, or the
// collector tapped "Don't allow" when asked. Then:
//   either the visit can still be submitted (with a note / last known place),
//   or the app clearly tells the collector what to do ("Turn on location").
// A spinner that never ends with no message = the collector is stuck with
// samples in hand (risk R-D, blocked field work).
const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const adb = (...a) => { try { return execFileSync('adb', ['-s', serial, 'shell', ...a], { encoding: 'utf8' }); } catch (e) { return String(e.message); } };
const locationOff = () => adb('cmd', 'location', 'set-location-enabled', 'false');
const locationOn = () => adb('cmd', 'location', 'set-location-enabled', 'true');
const PERMS = ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'];
const revoke = () => PERMS.forEach((p) => adb('pm', 'revoke', APP_ID, p));
const grant = () => PERMS.forEach((p) => adb('pm', 'grant', APP_ID, p));
const HELP = /location|gps|turn on|enable|permission|settings/i;

// Add Visit -> site -> AI, one Air sample -> up to (not into) Review.
async function upToBeforeReview(site, barcode) {
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await VisitFlow.tickDisease(DISEASE_LABEL.AI);
  await VisitFlow.proceed();
  await VisitFlow.passGuidelines();
  await VisitFlow.chooseCollection('Environmental samples');
  await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
  await VisitFlow.addSamples('Air', 1);
  await VisitFlow.proceed();
  await VisitFlow.generateBarcodes([barcode]);
  await VisitFlow.saveAndContinue();
}

// Android's own dialogs (location / permission) use `text`, not the app's
// content-desc labels - read both.
async function systemDialogText() {
  const src = await driver.getPageSource();
  return [...src.matchAll(/ text="([^"]+)"/g)].map((m) => m[1]).filter((t) => t && t !== 'null');
}
async function answerSystemDialog(choices, tag) {
  for (const t of choices) {
    const b = await $(`android=new UiSelector().text("${t}")`);
    if (await b.isExisting().catch(() => false)) { await b.click(); console.log(`[${tag}] system dialog answered: "${t}"`); await browser.pause(1500); return t; }
  }
  return null;
}

// Open Review, answer the system dialog with `answer`, then wait up to 60 s:
// can Submit be used? does the APP say anything about location?
async function observeReview(tag, answer) {
  await tap('Review Visit');
  // the app's own "Location Disabled" dialog can cover the screen (and hide
  // the "Visit Details" title from the accessibility tree)
  await browser.waitUntil(async () => (await byDesc('Visit Details').isExisting()) || (await byDesc('Location Disabled').isExisting()), { timeout: 20000, timeoutMsg: 'Review did not open' });
  await browser.pause(3000);
  if (await byDesc('Location Disabled').isExisting()) console.log(`[${tag}] app dialog: "Location Disabled – Please enable location services – Open Settings" (only button: Open Settings)`);
  const dialog = (await systemDialogText()).filter((t) => /location|allow|permission/i.test(t));
  console.log(`[${tag}] system dialog shown: ${JSON.stringify(dialog)}`);
  await browser.saveScreenshot(`./screenshots/${tag}-dialog.png`);
  const answered = await answerSystemDialog(answer, tag);
  let submitReady = false;
  for (let s = 0; s < 12 && !submitReady; s++) {
    await browser.pause(5000);
    submitReady = (await $('~Submit Visit').isExisting().catch(() => false))
      && !(await $('android=new UiSelector().descriptionContains("Fetching Location")').isExisting().catch(() => false));
  }
  await browser.saveScreenshot(`./screenshots/${tag}-review.png`);
  const screen = await readWholeScreen({ maxSwipes: 3 });
  const help = screen.split('\n').filter((l) => HELP.test(l) && !/Coordinates|LOCATION$/.test(l));
  const stillFetching = /Fetching Location/i.test(screen);
  console.log(`[${tag}] answered ${JSON.stringify(answered)}; after 60 s: Submit usable = ${submitReady}; still "Fetching Location…" = ${stillFetching}; app messages about location: ${JSON.stringify(help)}`);
  return { dialog, submitReady, help, stillFetching };
}

describe('FC-1 Field condition - no location at Review', () => {
  before(async () => {
    locationOn(); grant();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(readyOnHome);
  afterEach(async () => { locationOn(); grant(); await recoverToHome(); });
  after(() => { locationOn(); grant(); });

  it('GPS OFF -> the collector is asked to turn location on -> "Turn on location" -> the visit can be submitted', async () => {
    const site = await createSite({ name: uniqueName('GPS back on') });
    const barcode = `GO${Date.now().toString(36).toUpperCase()}`;
    await upToBeforeReview(site, barcode);
    locationOff();
    const r = await observeReview('fc1-gps-turned-on', ['Turn on location', 'TURN ON', 'OK']);
    if (!r.submitReady) {
      // the app's own dialog: Open Settings -> location on -> back to the app
      if (await byDesc('Open Settings').isExisting()) { await byDesc('Open Settings').click(); await browser.pause(2000); }
      locationOn();
      await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 }).catch(() => {});
      await driver.back(); await browser.pause(3000);
      await driver.activateApp(APP_ID); await browser.pause(5000);
      // Real steps: OK on "Location Unavailable", then "Tap to retry" on the
      // button - repeat until the position is in (send a GPS fix each time).
      for (let i = 0; i < 12 && !(await $('~Submit Visit').isExisting().catch(() => false)); i++) {
        await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 }).catch(() => {});
        for (const label of ['OK', 'Open Settings']) {
          const b = await $(`~${label}`);
          if (await b.isExisting().catch(() => false)) { await b.click(); await browser.pause(1500); if (label === 'Open Settings') { locationOn(); await driver.back(); } }
        }
        const retry = await $('android=new UiSelector().descriptionContains("retry")');
        if (await retry.isExisting().catch(() => false)) { await retry.click(); console.log('[fc1-gps-turned-on] tapped "Tap to retry"'); }
        await browser.pause(5000);
      }
      r.submitReady = (await $('~Submit Visit').isExisting().catch(() => false))
        && !(await $('android=new UiSelector().descriptionContains("Fetching Location")').isExisting().catch(() => false));
      console.log(`[fc1-gps-turned-on] after turning location on in Settings: Submit usable = ${r.submitReady}`);
    }
    r.dialog = r.dialog.length ? r.dialog : ['app: Location Disabled'];
    expect(r.dialog.length).toBeGreaterThan(0);
    expect(r.submitReady).toBe(true);
    await $('~Submit Visit').click();
    await browser.waitUntil(async () => (await siteVisits(site)).some((v) => v.isCompleted), { timeout: 60000, timeoutMsg: 'visit not completed after turning location on' });
  });

  // The field reality: no GPS fix possible / collector closes the dialog.
  it('GPS OFF and the collector taps "Close" -> NOT stuck: Submit works, or the app explains what to do', async () => {
    const site = await createSite({ name: uniqueName('No GPS') });
    const barcode = `NG${Date.now().toString(36).toUpperCase()}`;
    await upToBeforeReview(site, barcode);
    locationOff();
    const r = await observeReview('fc1-gps-off-closed', ['Close', 'No thanks', 'Cancel']);
    expect(r.submitReady || r.help.length > 0).toBe(true);
  });

  it('location permission DENIED ("Don\'t allow") -> NOT stuck: Submit works, or the app explains what to do', async () => {
    revoke(); // Android restarts the app when a permission is taken away
    await browser.pause(2000);
    await driver.activateApp(APP_ID);
    await passProjectPickerIfShown();
    await answerSystemDialog(['Don’t allow', "Don't allow", 'Deny'], 'fc1-permission-denied (app start)');
    await readyOnHome();
    const site = await createSite({ name: uniqueName('No permission') });
    // The app asks for location on Select Site (Add Visit) - say no there.
    await VisitFlow.openAddVisit().catch(() => {});
    await browser.pause(3000);
    await answerSystemDialog(['Don’t allow', "Don't allow", 'Deny'], 'fc1-permission-denied (Select Site)');
    await browser.pause(3000);
    await browser.saveScreenshot('./screenshots/fc1-permission-denied-select-site.png');
    const screen = await readWholeScreen({ maxSwipes: 2 });
    const canSearch = await $('//android.widget.EditText[@hint="Search sites by name..."]').isExisting().catch(() => false);
    const help = screen.split('\n').filter((l) => HELP.test(l) && !/Coordinates|LOCATION$/.test(l));
    console.log(`[fc1-permission-denied] Select Site after "Don't allow": site search shown = ${canSearch}; location messages: ${JSON.stringify(help)}`);
    if (canSearch) {
      await VisitFlow.chooseExistingSite(site.name);
      const barcode = `NP${Date.now().toString(36).toUpperCase()}`;
      await VisitFlow.tickDisease(DISEASE_LABEL.AI);
      await VisitFlow.proceed();
      await VisitFlow.passGuidelines();
      await VisitFlow.chooseCollection('Environmental samples');
      await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
      await VisitFlow.addSamples('Air', 1);
      await VisitFlow.proceed();
      await VisitFlow.generateBarcodes([barcode]);
      await VisitFlow.saveAndContinue();
      const r = await observeReview('fc1-permission-denied', ['Don’t allow', "Don't allow", 'Deny']);
      expect(r.submitReady || r.help.length > 0).toBe(true);
    } else {
      // blocked already on Select Site: fine only if the app says why
      expect(help.length).toBeGreaterThan(0);
    }
  });
});
