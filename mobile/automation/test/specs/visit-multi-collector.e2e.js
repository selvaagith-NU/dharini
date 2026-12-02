import { loginAs } from '../flows/login.flow.js';
import VisitFlow, { tapByLabel as tap } from '../pageobjects/visit-flow.page.js';
import { resetApp } from '../support/app.js';
import { byDesc, closeKeyboard, scrollIntoView } from '../support/ui.js';
import { createSite, siteVisits, uniqueName, userId, EMULATOR_GPS } from '../support/fixtures.js';
import { DISEASE_LABEL, recoverToHome, readyOnHome, quickVisitFromDetails } from '../flows/visit.flow.js';
import { openUpcomingCard, selectVisitsTab } from '../flows/visits-tab.flow.js';

// A site with TWO collectors. The server's rule (site-collectors.ts): the
// FIRST collector is the primary - planned visits are created under them -
// every collector sees the site's visits, and a visit submitted by any of
// them is completed for all.
//
//  - the SECOND collector can do the planned round from Pending -> Start Visit
//  - "Visited by" lets them add the other collector; both are saved
//  - the primary then sees that round as completed (not pending)
//  - a collector NOT on the site cannot pick it in Add Visit
//  - the second collector's Add Visit on the START day should fill Round 1
//    like the primary's does (suspected F40: the server only re-uses the
//    planned visit for the collector it belongs to)
const PRIMARY = { email: 'e2e-collector2@example.com', name: 'E2E CollectorTwo' };
const SECOND = { email: 'e2e-collector3@example.com', name: 'E2E CollectorThree' };
const OUTSIDER = 'e2e-collector@example.com';
const PROJECT = 'E2E-001';

const show = (visits) =>
  visits.map((v) => `R${v.round} ${String(v.visitScheduledAt).slice(0, 10)} ${v.isCompleted ? 'DONE' : v.visitStatus}`).join(' | ');

async function loginFresh(email) {
  await resetApp();
  await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
  await loginAs({ email, otp: process.env.TEST_OTP, projectCode: PROJECT });
  await readyOnHome();
}

// On the review screen: tick the "Visited by" checkbox of `name`.
async function tickVisitor(name) {
  await scrollIntoView(() => byDesc('Visited by'), { label: '"Visited by"' }).catch(() => {});
  const box = await scrollIntoView(
    async () => (await $$(`//android.widget.CheckBox[contains(@content-desc,"${name}")]`))[0] ?? $('~__none__'),
    { label: `"Visited by" checkbox for ${name}` }
  );
  if ((await box.getAttribute('checked')) !== 'true') await box.click();
  await browser.pause(400);
}

// Shortest visit from Add Visit Details, ticking `alsoVisitedBy` on review.
async function shortVisit(barcode, alsoVisitedBy) {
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
  if (alsoVisitedBy) await tickVisitor(alsoVisitedBy);
  await VisitFlow.submit();
}

describe('Visits - two collectors on one site', () => {
  it('the SECOND collector completes the planned Round 1 (Pending → Start Visit) and adds the primary in "Visited by"; both are saved', async () => {
    const site = await createSite({ name: uniqueName('Two coll'), collectors: [PRIMARY.email, SECOND.email] });
    await loginFresh(SECOND.email);
    await openUpcomingCard(site.name); // the second collector sees the site's planned visit
    await tap('Start Visit');
    await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
    await shortVisit(`M${Date.now().toString(36).toUpperCase()}`, PRIMARY.name);

    let visits = [];
    await browser.waitUntil(async () => (visits = await siteVisits(site, SECOND.email)).some((v) => v.isCompleted), {
      timeout: 30000, timeoutMsg: 'Round 1 was not completed on the server',
    });
    console.log(`[two] ${show(visits)}`);
    const done = visits.find((v) => v.isCompleted);
    expect(done.round).toBe(1);
    expect(visits.length).toBe(1); // no extra visit
    const ids = [...(done.visitedByIds ?? [])].sort();
    expect(ids).toEqual([await userId(PRIMARY.email), await userId(SECOND.email)].sort());
    await recoverToHome();
  });

  it('the PRIMARY collector then sees that round in Completed (done by the other collector)', async () => {
    const site = await createSite({ name: uniqueName('Two coll seen'), collectors: [PRIMARY.email, SECOND.email] });
    // the second collector does the visit
    await loginFresh(SECOND.email);
    await openUpcomingCard(site.name);
    await tap('Start Visit');
    await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
    await shortVisit(`N${Date.now().toString(36).toUpperCase()}`);
    await browser.waitUntil(async () => (await siteVisits(site, SECOND.email)).some((v) => v.isCompleted), { timeout: 30000 });
    await recoverToHome();

    // the primary logs in on the phone
    await loginFresh(PRIMARY.email);
    const { HomePage } = { HomePage: (await import('../pageobjects/home.page.js')).default };
    await HomePage.visitsTab.click();
    await byDesc('Your Visits').waitForExist({ timeout: 15000 });
    await selectVisitsTab('Completed');
    const card = await scrollIntoView(
      async () => (await $$(`android=new UiSelector().descriptionContains("${site.name}")`))[0] ?? $('~__none__'),
      { label: `completed card "${site.name}"`, maxSwipes: 20 }
    );
    expect(await card.isExisting()).toBe(true);
    // and the server agrees for the primary too
    expect((await siteVisits(site, PRIMARY.email)).find((v) => v.round === 1).isCompleted).toBe(true);
  });

  // QUESTION F42: collectors may read every site of their team, so an
  // unassigned collector DOES see the site (seen 2026-11-30). This records
  // today's behaviour; if the team decides "assigned only", flip it to 0.
  it('QUESTION F42: a collector NOT assigned to the site still sees it in Add Visit (team-wide visibility)', async () => {
    const site = await createSite({ name: uniqueName('Not mine'), collectors: [PRIMARY.email, SECOND.email] });
    await loginFresh(OUTSIDER);
    await VisitFlow.openAddVisit();
    const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
    await search.waitForExist({ timeout: 20000 });
    await search.click();
    await search.addValue(site.name);
    await closeKeyboard();
    await browser.pause(3000);
    await browser.saveScreenshot('./screenshots/outsider-site-search.png');
    expect((await $$(`android=new UiSelector().descriptionStartsWith("${site.name}")`)).length).toBeGreaterThan(0);
  });

  // The primary's Add Visit on the start day fills Round 1 (V45). The server's
  // findReusableVisit also requires the SAME collector as the planned visit,
  // so the second collector's Add Visit may create an extra round instead.
  it('KNOWN BUG F40: the SECOND collector\'s Add Visit on the start day fills Round 1 (no extra round)', async () => {
    const site = await createSite({ name: uniqueName('Two coll AV'), collectors: [PRIMARY.email, SECOND.email] });
    const before = await siteVisits(site, SECOND.email);
    await loginFresh(SECOND.email);
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await quickVisitFromDetails();
    await browser.waitUntil(async () => (await siteVisits(site, SECOND.email)).some((v) => v.isCompleted), { timeout: 30000 });
    const after = await siteVisits(site, SECOND.email);
    console.log(`[F40] before: ${show(before)}\n        after:  ${show(after)}`);
    expect(after.length).toBe(before.length);
    expect(after.find((v) => v.isCompleted).round).toBe(1);
  });
});
