import { loginAs } from '../flows/login.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard, scrollIntoView } from '../support/ui.js';
import { createSite, siteVisits, waitForVisit, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, DISEASE_LABEL, quickVisitFromDetails, recoverToHome, readyOnHome, passProjectPickerIfShown } from '../flows/visit.flow.js';
import { openVisitsTab, expandOverdue, overdueCount, findOverdueCard, hasOverdueCard, cardButton } from '../flows/visits-tab.flow.js';

// Edge cases around visits, rounds and dates - the kind of thing that works
// in the normal flow but breaks on an unusual day, order or repeat.
//
//  E1  Add Visit BEFORE the plan's start date
//  E2  Add Visit again on a "Once" site that is already done
//  E5  Add Visit after the plan has ENDED
//  E7  A skipped round stays skipped (after leaving and reopening the app)
//  E9  Add Visit Details offers only the SITE's diseases
//  E12 Double-tap "Submit Visit" saves the visit once
//
// Every case reads the rounds on the server before and after, and prints
// them, so a failure shows exactly what happened.

const show = (visits) =>
  visits.map((v) => `R${v.round} ${String(v.visitScheduledAt).slice(0, 10)} ${v.isCompleted ? 'DONE' : v.visitStatus}`).join(' | ') || '(none)';
const day = (iso) => String(iso).slice(0, 10);

// Home -> Add Visit -> type the site name. Returns true if the site can be picked.
async function siteSelectable(siteName) {
  await VisitFlow.openAddVisit();
  const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
  await search.waitForExist({ timeout: 20000 });
  await search.click();
  await search.addValue(siteName);
  await closeKeyboard();
  await browser.pause(2500);
  return (await $$(`android=new UiSelector().descriptionStartsWith("${siteName}")`)).length > 0;
}

// Close the app completely and open it again (fresh lists from the server).
async function reopenApp() {
  await driver.terminateApp(APP_ID);
  await browser.pause(2000);
  await driver.activateApp(APP_ID);
  if (await passProjectPickerIfShown()) console.log('[app] F31: asked to select the only project again after reopening');
  await readyOnHome();
}

// Full shortest visit on a site through Add Visit; returns server visits before/after.
async function addVisitOn(site) {
  const before = await siteVisits(site);
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await quickVisitFromDetails();
  await browser.waitUntil(async () => (await siteVisits(site)).filter((v) => v.isCompleted).length > before.filter((v) => v.isCompleted).length, {
    timeout: 30000, timeoutMsg: 'The visit was not completed on the server',
  });
  const after = await siteVisits(site);
  console.log(`[edge] ${site.name}\n   before: ${show(before)}\n   after:  ${show(after)}`);
  return { before, after };
}

describe('Visit edge cases - unusual day, order and repeat', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });

  beforeEach(readyOnHome);
  afterEach(recoverToHome);

  // A plan starting tomorrow has its Round 1 tomorrow. A visit today must not
  // take "Round 1" and push the planned start-date visit to Round 2 (the app's
  // own code warns about exactly this). Acceptable: the site cannot be picked
  // yet, OR the start-date visit stays Round 1.
  it('KNOWN BUG F27 (E1): Add Visit BEFORE the start date does not take over Round 1 of the plan', async () => {
    const site = await createSite({ name: uniqueName('E1 starts tomorrow'), startDaysAgo: -1 });
    const plannedDay = day((await siteVisits(site))[0].visitScheduledAt);
    if (!(await siteSelectable(site.name))) {
      console.log('[E1] site cannot be picked before its start date - OK');
      return;
    }
    await recoverToHome();
    await readyOnHome();
    const { after } = await addVisitOn(site);
    const planned = after.find((v) => day(v.visitScheduledAt) === plannedDay && !v.isCompleted);
    expect(planned).toBeDefined();
    expect(planned.round).toBe(1);
  });

  // A "Once" plan has one visit. Once it is done, another Add Visit should not
  // silently make the one-time site a two-round site.
  it('KNOWN BUG F28 (E2): Add Visit again on a finished "Once" site does not create a Round 2', async () => {
    const site = await createSite({ name: uniqueName('E2 once twice') });
    await addVisitOn(site); // start day: fills Round 1 (see round-selection tests)
    await recoverToHome();
    await readyOnHome();
    const { before, after } = await addVisitOn(site);
    expect(before.length).toBe(1);
    expect(after.length).toBe(1);
  });

  // A plan that ended (expiry date in the past). Add Visit should be blocked,
  // or fill one of its open (overdue) rounds - not add a round after the end.
  it('KNOWN BUG F29 (E5): Add Visit after the plan ENDED does not add a round outside the plan', async () => {
    const site = await createSite({ name: uniqueName('E5 ended'), startDaysAgo: 35, interval: 30, days: ['Monday'], durationMonths: 1 });
    const expiry = day(site.collectionExpiryDate);
    if (!(await siteSelectable(site.name))) {
      console.log('[E5] ended site cannot be picked - OK');
      return;
    }
    await recoverToHome();
    await readyOnHome();
    const { before, after } = await addVisitOn(site);
    const outside = after.filter((v) => day(v.visitScheduledAt) > expiry);
    console.log(`[E5] plan ended ${expiry}; visits after the end: ${show(outside)}`);
    expect(after.length).toBe(before.length);
    expect(outside.length).toBe(0);
  });

  // Mark as Skipped, leave the app and come back: the round must stay skipped
  // on the server and must not come back to the Overdue list.
  it('E7: a skipped round stays skipped after closing and reopening the app', async () => {
    const site = await createSite({ name: uniqueName('E7 skip'), startDaysAgo: 2 });
    // The app keeps the Overdue list it loaded earlier; a site made seconds
    // ago through the API is not in it yet. Reopen the app for a fresh list.
    await reopenApp();
    await openVisitsTab();
    await expandOverdue();
    const card = await findOverdueCard(site.name);
    await (await cardButton('Mark as Skipped', card)).click();
    await browser.pause(3000);
    await waitForVisit(site, (v) => v.round === 1 && v.visitStatus === 'skipped', { what: 'round 1 skipped' });

    // leave the app completely and come back
    await reopenApp();
    await openVisitsTab();
    if ((await overdueCount()) > 0) await expandOverdue();
    expect(await hasOverdueCard(site.name)).toBe(false);
    const v = (await siteVisits(site)).find((x) => x.round === 1);
    expect(v.visitStatus).toBe('skipped');
    expect(v.isCompleted).toBe(false);
  });

  // An FMD-only site. The screen says "Choose the diseases for this visit from
  // the diseases associated with the PROJECT", and it offers AI, FMD and LSD
  // (seen 2026-11-29). That matches its own text, so this records the
  // behaviour; whether a visit may record a disease the SITE is not set up for
  // is an open question for the team (F30). If they decide "site diseases
  // only", change the expectation to ['FMD'].
  it('E9 (question F30): Add Visit Details offers the PROJECT\'s diseases, not only the site\'s', async () => {
    const site = await createSite({ name: uniqueName('E9 FMD only'), disease: 'FMD' });
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await scrollIntoView(() => byDesc(DISEASE_LABEL.FMD), { label: 'FMD disease' });
    const offered = [];
    for (const [k, label] of Object.entries(DISEASE_LABEL)) if (await byDesc(label).isExisting()) offered.push(k);
    console.log(`[E9] site diseases: FMD; offered on Add Visit Details: ${offered.join(', ')}`);
    await browser.saveScreenshot('./screenshots/E9-diseases-offered.png');
    expect(offered).toEqual(['AI', 'FMD', 'LSD']);
  });

  // Double-tap on Submit: one completed visit, one sample - nothing twice.
  it('E12: double-tapping "Submit Visit" saves the visit and its sample only once', async () => {
    const site = await createSite({ name: uniqueName('E12 double submit') });
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await VisitFlow.tickDisease(DISEASE_LABEL.AI);
    await VisitFlow.proceed();
    await VisitFlow.passGuidelines();
    await VisitFlow.chooseCollection('Environmental samples');
    await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
    await VisitFlow.addSamples('Air', 1);
    await VisitFlow.proceed();
    await VisitFlow.generateBarcodes([`W${Date.now().toString(36).toUpperCase()}`]);
    await VisitFlow.saveAndContinue();
    await VisitFlow.reviewVisit();
    const btn = await scrollIntoView(() => byDesc('Submit Visit'), { label: '"Submit Visit"' });
    await driver.execute('mobile: doubleClickGesture', { elementId: btn.elementId });
    await byDesc('Visit saved successfully').waitForExist({ timeout: 45000 });
    await browser.pause(5000);

    const visits = await siteVisits(site);
    console.log(`[E12] ${show(visits)}; samples per visit: ${visits.map((v) => (v.samples ?? []).length).join(',')}`);
    expect(visits.filter((v) => v.isCompleted).length).toBe(1);
    expect(visits.length).toBe(1);
    expect(visits.reduce((n, v) => n + (v.samples ?? []).length, 0)).toBe(1);
  });
});
