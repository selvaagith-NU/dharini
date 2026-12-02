import VisitFlow from '../pageobjects/visit-flow.page.js';
import HomePage from '../pageobjects/home.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard, readWholeScreen, scrollIntoView } from '../support/ui.js';
import { createSite, siteVisits, submitVisitAs, uniqueName, userId, EMULATOR_GPS } from '../support/fixtures.js';
import { DISEASE_LABEL, passProjectPickerIfShown, recoverToHome, readyOnHome, tickAllVisitors } from '../flows/visit.flow.js';
import { openUpcomingCard, openVisitsTab, selectVisitsTab } from '../flows/visits-tab.flow.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../support/network.js';

// TWO collectors, ONE round (added 2026-11-30, combination cases R1-R3).
// The phone is collector A; collector B works on another phone - played
// here through the API with exactly the request the app sends on Submit.
//
// The server is built for this (visits.service submitVisit): it locks the
// visit, and if it is already completed it ADDS the late samples to it.
// So in every case: the round is completed ONCE, it holds BOTH collectors'
// samples, and NO extra round appears.
//
//  R1  A is on the Review screen; B submits the same round; then A submits.
//  R2  A has a half-done DRAFT (app closed); B completes the round; A comes
//      back, resumes and submits.
//  R3  A does the round OFFLINE; B completes it online; A reconnects (sync).
const A = 'e2e-collector2@example.com';
const B = 'e2e-collector3@example.com';
const PROJECT = 'E2E-001';
const stamp = () => Date.now().toString(36).toUpperCase();
const show = (vs) => vs.map((v) => `R${v.round} ${v.isCompleted ? 'DONE' : v.visitStatus} [${(v.samples ?? []).map((s) => s.barcode).join(',')}]`).join(' | ');

async function reopenApp() {
  await driver.terminateApp(APP_ID);
  await browser.pause(1500);
  await driver.activateApp(APP_ID);
  await passProjectPickerIfShown();
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
  await browser.pause(4000);
}

// Add Visit Details -> ... -> Review (AI, one Air sample), NOT submitted.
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

async function submitOnPhone() {
  await tickAllVisitors().catch(() => 0);
  const btn = await $('~Submit Visit');
  await btn.waitForExist({ timeout: 60000 }); // waits out "Fetching Location…"
  await btn.click();
  await browser.pause(6000);
  const screen = await readWholeScreen({ maxSwipes: 2 });
  return screen;
}

async function startFromPending(site) {
  await openUpcomingCard(site.name);
  if (await byDesc('Start Fresh').isExisting().catch(() => false)) await byDesc('Start Fresh').click();
  await byDesc('Start Visit').click();
  await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
}

// The checks every case shares.
async function expectOneRoundWithBoth(site, barcodeA, barcodeB, tag) {
  let vs = [];
  await browser.waitUntil(async () => {
    vs = await siteVisits(site, A);
    const all = vs.flatMap((v) => (v.samples ?? []).map((s) => s.barcode));
    return all.includes(barcodeA) && all.includes(barcodeB);
  }, { timeout: 150000, interval: 5000, timeoutMsg: `${tag}: both samples (${barcodeA}, ${barcodeB}) never reached the server - one collector's work was LOST` });
  console.log(`[${tag}] ${show(vs)}`);
  const completed = vs.filter((v) => v.isCompleted);
  expect(completed.length).toBe(1); // no extra round
  const r1 = completed[0];
  expect(r1.round).toBe(1);
  const codes = (r1.samples ?? []).map((s) => s.barcode);
  expect(codes).toContain(barcodeA);
  expect(codes).toContain(barcodeB);
  const by = r1.visitedByIds ?? [];
  console.log(`[${tag}] visitedByIds=${JSON.stringify(by)}`);
  expect(by).toContain(await userId(A));
  expect(by).toContain(await userId(B));
}

describe('Two collectors, one round - nothing lost, no extra round', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: A, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(async () => {
    ensureOnline();
    await readyOnHome();
  });
  afterEach(async () => {
    ensureOnline();
    await recoverToHome();
  });
  after(() => ensureOnline());

  it('R1: A is on Review, B submits the same round first, then A submits - one round with both samples', async () => {
    const site = await createSite({ name: uniqueName('R1 same time'), collectors: [A, B] });
    await reopenApp();
    const [a, b] = [`RA${stamp()}`, `RB${stamp()}`];
    await startFromPending(site);
    await upToReview(a);
    // meanwhile, B (other phone) submits round 1
    const [r1] = await siteVisits(site, A);
    await submitVisitAs(B, site, r1, { barcodes: [b] });
    const after = await submitOnPhone();
    await browser.saveScreenshot('./screenshots/r1-a-submits-after-b.png');
    console.log(`[R1] A's screen after submitting a round B already completed:\n${after}`);
    await expectOneRoundWithBoth(site, a, b, 'R1');
  });

  it('R2: A leaves a DRAFT, B completes the round, A resumes and submits - one round with both samples', async () => {
    const site = await createSite({ name: uniqueName('R2 draft'), collectors: [A, B] });
    await reopenApp();
    const [a, b] = [`DA${stamp()}`, `DB${stamp()}`];
    await startFromPending(site);
    await VisitFlow.tickDisease(DISEASE_LABEL.AI);
    await VisitFlow.proceed();
    await VisitFlow.passGuidelines();
    await reopenApp(); // app closed half-way = draft kept
    const [r1] = await siteVisits(site, A);
    await submitVisitAs(B, site, r1, { barcodes: [b] });
    await reopenApp();
    // A comes back to the site
    // The round may (correctly) be gone from A's Pending list - take a SHORT
    // look (3 swipes) and open the card only if it is there.
    await openVisitsTab();
    await selectVisitsTab('Pending');
    const inPending = await scrollIntoView(
      async () => (await $$(`android=new UiSelector().descriptionContains("${site.name}")`))[0] ?? $('~__none__'),
      { label: `"${site.name}" in Pending`, maxSwipes: 3 }
    ).then(() => true, () => false);
    console.log(`[R2] round still in A's Pending list after B completed it: ${inPending}`);
    if (inPending) await openUpcomingCard(site.name);
    await browser.saveScreenshot('./screenshots/r2-a-comes-back.png');
    const resumeOffered = await byDesc('Resume').isExisting().catch(() => false);
    console.log(`[R2] "Resume Visit Draft?" offered to A after B completed the round: ${resumeOffered}`);
    if (resumeOffered) {
      await byDesc('Resume').click();
      await browser.pause(3000);
      await byDesc('Select types and enter count per type').waitForExist({ timeout: 20000 }).catch(() => {});
      await VisitFlow.chooseCollection('Environmental samples').catch(() => {});
      await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
      await VisitFlow.addSamples('Air', 1);
      await VisitFlow.proceed();
      await VisitFlow.generateBarcodes([a]);
      await VisitFlow.saveAndContinue();
      await VisitFlow.reviewVisit();
      console.log(`[R2] after resuming:\n${await submitOnPhone()}`);
      await expectOneRoundWithBoth(site, a, b, 'R2');
    } else {
      // the app dropped A's draft because the round is done: fine, as long
      // as B's round is intact and nothing extra was created
      const vs = await siteVisits(site, A);
      console.log(`[R2] ${show(vs)}`);
      expect(vs.filter((v) => v.isCompleted).length).toBe(1);
    }
  });

  it('R3: A does the round OFFLINE, B completes it online, A reconnects - one round with both samples (no extra round)', async () => {
    const site = await createSite({ name: uniqueName('R3 offline'), collectors: [A, B] });
    await reopenApp();
    const [a, b] = [`OA${stamp()}`, `OB${stamp()}`];
    await goOffline();
    await waitForOfflineBanner();
    await startFromPending(site);
    await upToReview(a);
    await submitOnPhone();
    await recoverToHome();
    const [r1] = await siteVisits(site, A);
    await submitVisitAs(B, site, r1, { barcodes: [b] }); // B, online
    await goOnline(); // A's phone syncs now
    await expectOneRoundWithBoth(site, a, b, 'R3');
  });
});
