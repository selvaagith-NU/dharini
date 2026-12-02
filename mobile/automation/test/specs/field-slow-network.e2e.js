import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { createSite, siteVisits, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { reopenApp, shortVisitToReview } from '../flows/offline.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { screenTextNow } from '../support/ui.js';
import { ensureOnline } from '../support/network.js';
import { startBadNetwork, stopBadNetwork, setMode, requests } from '../support/bad-network.js';

// FC-5 FIELD CONDITION: a SLOW or BAD mobile line while submitting (added
// 2026-12-01, TEST-STRATEGY §4.2, risks R-A loss / R-B duplicates).
//
// The bad line is made by a relay on the Mac between the app and the test
// backend (test/support/bad-network.js - the emulator's own network shaping
// has no effect on this emulator). The app gives up on an answer after 30 s
// (mobile hooks/api.dart) and keeps a failed visit in its queue; the queue is
// retried every 5 minutes and when the connection comes back (sync_service).
//
//   FC-5a slow 2G-like line (1.5 s each way, ~4 KB/s) -> submitted once
//   FC-5b the server SAVES the visit but its answer never reaches the phone
//         (held 45 s, past the app's 30 s) -> the phone re-sends later ->
//         still once (never twice), and what the collector sees
//   FC-5c the line drops in the MIDDLE of the upload -> not lost, sent once
// Run alone: the test backend is restarted on another port for this file.
const RETRY_WAIT = 7 * 60000; // auto-sync every 5 min + margin
const stamp = () => Date.now().toString(36).toUpperCase();
const SUBMIT = /submit-visit/;
const submitsSince = (t0) => requests.filter((r) => r.at >= t0 && SUBMIT.test(r.line)).length;

// What the collector sees for `ms` after tapping Submit (snackbars are brief,
// so the screen is read every 2 s).
async function watchScreen(ms, tag) {
  const seen = new Set();
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const t = await screenTextNow().catch(() => '');
    for (const msg of t.split('\n')) {
      if (/fail|error|saved|offline|sync|submitted|success|try again|no internet/i.test(msg)) seen.add(msg.trim().slice(0, 120));
    }
    await browser.pause(2000);
  }
  await browser.saveScreenshot(`./screenshots/${tag}.png`);
  console.log(`[${tag}] messages seen: ${[...seen].join(' | ') || 'none'}`);
  return [...seen];
}

async function serverCopies(site, barcode) {
  const vs = await siteVisits(site);
  return {
    copies: vs.flatMap((v) => (v.samples ?? []).filter((s) => s.barcode === barcode)).length,
    done: vs.filter((v) => v.isCompleted).length,
  };
}

async function submitVisitOnline(site, barcode) {
  await reopenApp();
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await shortVisitToReview(barcode);
  const btn = await $('~Submit Visit');
  await btn.waitForExist({ timeout: 60000 });
  return btn;
}

describe('FC-5 Field condition - slow or bad mobile line while submitting', () => {
  before(async () => {
    ensureOnline();
    await startBadNetwork();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(async () => { setMode('pass'); await readyOnHome(); });
  afterEach(async () => { setMode('pass'); await recoverToHome(); });
  after(async () => { setMode('pass'); await stopBadNetwork(); });

  it('FC-5a: slow 2G-like line (1.5 s each way, ~4 KB/s) -> the visit is submitted once', async () => {
    const site = await createSite({ name: uniqueName('Slow line') });
    const barcode = `SL${stamp()}`;
    const btn = await submitVisitOnline(site, barcode);
    setMode({ delayMs: 1500, bytesPerSec: 4000 }); // the whole app is on the slow line now
    const t0 = Date.now();
    await btn.click();
    const msgs = await watchScreen(20000, 'fc5a-slow-line');
    let s;
    await browser.waitUntil(async () => (s = await serverCopies(site, barcode)).copies > 0, {
      timeout: RETRY_WAIT, interval: 5000, timeoutMsg: `visit ${barcode} never reached the server over the slow line`,
    });
    console.log(`[fc5a] on the server after ${Math.round((Date.now() - t0) / 1000)} s; submits sent: ${submitsSince(t0)}`);
    setMode('pass');
    await browser.pause(10000);
    s = await serverCopies(site, barcode);
    console.log(`[fc5a] sample found ${s.copies}x, completed rounds ${s.done}; messages: ${msgs.join(' | ') || 'none'}`);
    expect(s.copies).toBe(1);
    expect(s.done).toBe(1);
  });

  it('FC-5b: the server saves the visit but its ANSWER is lost (held past the app\'s 30 s) -> re-sent later -> still once', async () => {
    const site = await createSite({ name: uniqueName('Answer lost') });
    const barcode = `AL${stamp()}`;
    const btn = await submitVisitOnline(site, barcode);
    setMode({ holdResponseMs: 45000 }, { match: SUBMIT, times: 1 });
    const t0 = Date.now();
    await btn.click();
    const msgs = await watchScreen(50000, 'fc5b-answer-lost');
    const first = await serverCopies(site, barcode);
    console.log(`[fc5b] after the lost answer: on the server ${first.copies}x (saved although the phone did not hear back)`);
    // the phone should send it again (connection back / 5-min timer) - and the
    // server must not save it a second time
    await browser.waitUntil(async () => submitsSince(t0) >= 2, { timeout: RETRY_WAIT, interval: 10000 }).catch(() => {});
    await browser.pause(15000);
    const s = await serverCopies(site, barcode);
    console.log(`[fc5b] submits sent by the phone: ${submitsSince(t0)}; sample found ${s.copies}x, completed rounds ${s.done}; messages: ${msgs.join(' | ') || 'none'}`);
    expect(s.copies).toBe(1);
    expect(s.done).toBe(1);
  });

  it('FC-5c: the line drops in the MIDDLE of the upload -> not lost, sent once', async () => {
    const site = await createSite({ name: uniqueName('Cut upload') });
    const barcode = `CU${stamp()}`;
    const btn = await submitVisitOnline(site, barcode);
    setMode({ cutAfterBytes: 300 }, { match: SUBMIT, times: 1 }); // only the first try is cut
    const t0 = Date.now();
    await btn.click();
    const msgs = await watchScreen(20000, 'fc5c-cut-upload');
    let s;
    await browser.waitUntil(async () => (s = await serverCopies(site, barcode)).copies > 0, {
      timeout: RETRY_WAIT, interval: 10000, timeoutMsg: `visit ${barcode} whose upload was cut never reached the server (the phone did not retry within 7 min)`,
    });
    console.log(`[fc5c] arrived after ${Math.round((Date.now() - t0) / 1000)} s; submits sent: ${submitsSince(t0)}`);
    await browser.pause(15000);
    s = await serverCopies(site, barcode);
    console.log(`[fc5c] sample found ${s.copies}x, completed rounds ${s.done}; messages: ${msgs.join(' | ') || 'none'}`);
    expect(s.copies).toBe(1);
    expect(s.done).toBe(1);
  });
});
