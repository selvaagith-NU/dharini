import { execFileSync } from 'node:child_process';
import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, recoverToHome, readyOnHome, passProjectPickerIfShown } from '../flows/visit.flow.js';
import { reopenApp, shortVisitToReview, tapSubmit } from '../flows/offline.flow.js';
import { openUpcomingCard } from '../flows/visits-tab.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { byDesc, readWholeScreen } from '../support/ui.js';
import { ensureOnline } from '../support/network.js';

// FC-8 FIELD CONDITION: INTERRUPTIONS in the middle of a visit (added
// 2026-12-01, TEST-STRATEGY §4.2, risk R-A data loss).
//
// A collector at a farm gets a phone call, switches to WhatsApp/camera, turns
// the phone sideways - or Android closes the app in the background to free
// memory (common on low-end phones). Each case starts on the Review screen
// with everything entered (disease, Air sample, barcode), interrupts, comes
// back, and then:
//   - the entered work is still there (Review shows the barcode), and
//   - Submit sends it exactly once.
//   FC-8a app in the background for 20 s
//   FC-8b incoming phone call (emulator console "gsm call"), then hung up
//   FC-8c screen rotated to landscape and back
//   FC-8d Android kills the app while it is in the background -> reopened ->
//         the visit is offered as a draft with everything kept
const stamp = () => Date.now().toString(36).toUpperCase();
const CALLER = '5551234';

// emulator console (adb emu does not answer on this emulator; nc does)
function emuConsole(cmd) {
  return execFileSync('sh', ['-c', `( printf '${cmd}\\r\\nquit\\r\\n'; sleep 1 ) | nc localhost 5554`], { encoding: 'utf8' });
}
const adb = (...a) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL || 'emulator-5554', ...a], { encoding: 'utf8' });

async function toReview(tag) {
  const site = await createSite({ name: uniqueName(`Interrupt ${tag}`) });
  const barcode = `IN${stamp()}`;
  await reopenApp();
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await shortVisitToReview(barcode);
  await $('~Submit Visit').waitForExist({ timeout: 60000 });
  return { site, barcode };
}

// after the interruption: still on Review with the barcode, then submit once
async function expectKeptAndSubmitOnce({ site, barcode }, tag) {
  // the Review can take a few seconds to build again (after Resume: ~5 s)
  const onReview = await $('~Submit Visit').waitForExist({ timeout: 30000 }).then(() => true, () => false);
  const screen = await readWholeScreen({ maxSwipes: 8 }).catch(() => '');
  await browser.saveScreenshot(`./screenshots/${tag}-after.png`);
  console.log(`[${tag}] back after the interruption: on Review = ${onReview}; barcode ${barcode} still shown = ${screen.includes(barcode)}`);
  expect(onReview).toBe(true);
  expect(screen).toContain(barcode);
  await tapSubmit();
  await onceOnServer(site, barcode, tag);
}

async function onceOnServer(site, barcode, tag) {
  let vs = [];
  await browser.waitUntil(async () => (vs = await siteVisits(site)).some((v) => (v.samples ?? []).some((s) => s.barcode === barcode)), {
    timeout: 150000, interval: 5000, timeoutMsg: `[${tag}] ${barcode} never reached the server`,
  });
  await browser.pause(10000);
  vs = await siteVisits(site);
  const copies = vs.flatMap((v) => (v.samples ?? []).filter((s) => s.barcode === barcode)).length;
  console.log(`[${tag}] on the server: sample ${copies}x, completed rounds ${vs.filter((v) => v.isCompleted).length}`);
  expect(copies).toBe(1);
  expect(vs.filter((v) => v.isCompleted).length).toBe(1);
}

describe('FC-8 Field condition - interruptions in the middle of a visit', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(async () => { ensureOnline(); await readyOnHome(); });
  afterEach(async () => {
    try { emuConsole(`gsm cancel ${CALLER}`); } catch { /* no call */ }
    await driver.setOrientation('PORTRAIT').catch(() => {});
    await driver.activateApp(APP_ID).catch(() => {});
    await recoverToHome();
  });

  it('FC-8a: the app goes to the background for 20 s (another app opened) -> the visit is still there and is submitted once', async () => {
    const v = await toReview('bg');
    await driver.execute('mobile: backgroundApp', { seconds: 20 });
    await expectKeptAndSubmitOnce(v, 'fc8a-background');
  });

  it('FC-8b: an incoming phone call during the visit, then hung up -> the visit is still there and is submitted once', async () => {
    const v = await toReview('call');
    emuConsole(`gsm call ${CALLER}`);
    await browser.pause(8000);
    await browser.saveScreenshot('./screenshots/fc8b-call-ringing.png');
    emuConsole(`gsm cancel ${CALLER}`);
    await browser.pause(3000);
    // after the call Android normally returns to the app; if not, the user taps it
    if (!(await $('~Submit Visit').isExisting().catch(() => false))) await driver.activateApp(APP_ID);
    await expectKeptAndSubmitOnce(v, 'fc8b-call');
  });

  it('FC-8c: the screen is rotated to landscape and back -> the visit is still there and is submitted once', async () => {
    const v = await toReview('rotate');
    await driver.setOrientation('LANDSCAPE');
    await browser.pause(3000);
    await browser.saveScreenshot('./screenshots/fc8c-landscape.png');
    const landscapeOk = await $('~Submit Visit').isExisting().catch(() => false);
    console.log(`[fc8c] in landscape: Review still shown = ${landscapeOk}`);
    await driver.setOrientation('PORTRAIT');
    await expectKeptAndSubmitOnce(v, 'fc8c-rotate');
  });

  it('FC-8d: Android closes the app in the background to free memory -> reopened -> the visit is offered as a draft with everything kept, submitted once', async () => {
    const v = await toReview('killed');
    await driver.execute('mobile: pressKey', { keycode: 3 }); // HOME - app to the background
    await browser.pause(3000);
    adb('shell', 'am', 'kill', APP_ID); // what Android does to background apps under memory pressure
    await browser.pause(2000);
    let alive = '';
    try { alive = adb('shell', 'pidof', APP_ID).trim(); } catch { /* pidof exits 1 when the process is gone = killed */ }
    console.log(`[fc8d] app process after "am kill": ${alive || 'gone'}`);
    await driver.activateApp(APP_ID);
    await passProjectPickerIfShown().catch(() => {});
    await browser.pause(4000);
    // Flutter starts again from scratch: the work must come back through the draft
    const stillOnReview = await $('~Submit Visit').isExisting().catch(() => false);
    if (!stillOnReview) {
      await readyOnHome();
      await openUpcomingCard(v.site.name);
      await browser.pause(3000);
      const offered = await byDesc('Resume Visit Draft?').isExisting().catch(() => false);
      await browser.saveScreenshot('./screenshots/fc8d-reopened.png');
      console.log(`[fc8d] reopened: "Resume Visit Draft?" offered = ${offered}`);
      expect(offered).toBe(true);
      await byDesc('Resume').click();
      await byDesc('Visit Details').waitForExist({ timeout: 20000 });
    }
    await expectKeptAndSubmitOnce(v, 'fc8d-killed');
  });
});
