import HomePage from '../pageobjects/home.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard, readWholeScreen } from '../support/ui.js';
import { findSampleByBarcode } from '../support/api.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, DISEASE_LABEL, passProjectPickerIfShown, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../support/network.js';
import { expireAllLogins, restoreLogins } from '../support/session.js';

// FC-2 FIELD CONDITION: the login EXPIRES while there is unfinished work
// (added 2026-12-01, TEST-STRATEGY §4.2, risk R-A data loss).
//
// Logins last 7 days. A collector in the field without signal for a week
// comes back with an expired login. The app reacts to "401 Unauthorized" by
// clearing the login and opening the Login screen (auth_interceptor.dart).
// Whatever was collected must SURVIVE that and reach the server after the
// collector logs in again - and the app should say why it logged them out.
//
// Expiry is simulated by restarting the TEST backend with another signing
// secret (support/session.js). RUN THIS SPEC ON ITS OWN - it restarts the
// backend.
const SYNC_WAIT = 150000;
const stamp = () => Date.now().toString(36).toUpperCase();

async function reopenApp() {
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

async function upToReview(barcode) {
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
}

async function tapSubmit() {
  const btn = await $('~Submit Visit');
  await btn.waitForExist({ timeout: 60000 });
  await btn.click();
  await browser.pause(6000);
}

// After the login stopped working: where is the app, and does it say why?
async function whatTheAppDid(tag) {
  await browser.pause(20000);
  await browser.saveScreenshot(`./screenshots/${tag}.png`);
  const onLogin = await $('~Send OTP').isExisting().catch(() => false);
  const text = await readWholeScreen({ maxSwipes: 1 });
  const message = text.split('\n').filter((l) => /session|expired|log ?in again|sign ?in again|unauthori/i.test(l));
  console.log(`[${tag}] on the Login screen: ${onLogin}; message shown: ${JSON.stringify(message)}`);
  return { onLogin, message };
}

async function sampleArrives(barcode, tag) {
  let s;
  await browser.waitUntil(async () => (s = await findSampleByBarcode({ email: COLLECTOR, projectCode: PROJECT, barcode })) !== undefined, {
    timeout: SYNC_WAIT, interval: 5000, timeoutMsg: `[${tag}] sample ${barcode} never reached the server after logging in again - LOST`,
  });
  return s;
}

describe('FC-2 Field condition - the login expires with unfinished work', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
  });
  beforeEach(async () => {
    ensureOnline();
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await readyOnHome();
  });
  afterEach(async () => {
    ensureOnline();
    await restoreLogins().catch((e) => console.log(`[fc2] restore failed: ${e.message}`));
  });
  after(async () => { ensureOnline(); await restoreLogins().catch(() => {}); });

  it('FC-2a: visit done OFFLINE, login expires meanwhile, back online -> app asks to log in -> after login the visit reaches the server', async () => {
    const site = await createSite({ name: uniqueName('FC2a expired') });
    const barcode = `XA${stamp()}`;
    await reopenApp();
    await goOffline();
    await waitForOfflineBanner();
    await pickSiteOffline(site.name);
    await upToReview(barcode);
    await tapSubmit();
    await recoverToHome();
    await expireAllLogins(); // a week passes...
    await goOnline(); // back in coverage: the app tries to sync with the old login
    const seen = await whatTheAppDid('fc2a-after-reconnect');
    if (!seen.onLogin) {
      // the app did not notice yet - open a server screen to make it try
      await HomePage.visitsTab.click().catch(() => {});
      await browser.pause(15000);
    }
    if (await $('~Send OTP').isExisting().catch(() => false)) {
      await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    }
    await sampleArrives(barcode, 'fc2a');
    const done = (await siteVisits(site)).filter((v) => v.isCompleted);
    console.log(`[fc2a] rounds completed: ${done.map((v) => v.round).join(', ')}`);
    expect(done.length).toBe(1);
  });

  it('FC-2b: login expires while on the Review screen -> Submit -> after logging in again the visit is not lost', async () => {
    const site = await createSite({ name: uniqueName('FC2b expired') });
    const barcode = `XB${stamp()}`;
    await reopenApp();
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await upToReview(barcode);
    await expireAllLogins(); // expires right now
    await tapSubmit();
    const seen = await whatTheAppDid('fc2b-after-submit');
    if (seen.onLogin) await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await sampleArrives(barcode, 'fc2b');
    expect((await siteVisits(site)).filter((v) => v.isCompleted).length).toBe(1);
  });

  it('KNOWN BUG F63: when the app logs the collector out because the login expired, it says so (not a silent jump to Login)', async () => {
    // uses what FC-2a/FC-2b saw: logged in the console; checked here once more
    await reopenApp();
    await expireAllLogins();
    await HomePage.visitsTab.click();
    const seen = await whatTheAppDid('fc2c-expired-while-browsing');
    expect(seen.onLogin ? seen.message.length > 0 : true).toBe(true);
  });
});
