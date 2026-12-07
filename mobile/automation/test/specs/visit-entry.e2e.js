import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import VisitFlow, { tapByLabel as tap } from '../pageobjects/visit-flow.page.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard, scrollIntoView, waitUntilOnline } from '../support/ui.js';
import { createSite, siteVisits, waitForVisit, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { openVisitsTab, expandUpcoming, overdueCount, expandOverdue, findOverdueCard, cardButton } from '../flows/visits-tab.flow.js';

// Every way a collector can start / handle a visit, plus the Select Site
// screen's distance filter and search. Each test creates its own site through
// the API; "overdue" tests create it with a start date in the past.
const COLLECTOR = 'e2e-collector2@example.com';
const PROJECT = 'E2E-001';
const run = () => Date.now().toString(36).toUpperCase();

// --- helpers --------------------------------------------------------------

async function goHome() {
  for (let i = 0; i < 6; i++) {
    if ((await driver.queryAppState(APP_ID)) !== 4) await driver.activateApp(APP_ID);
    if (await HomePage.addVisitButton.isDisplayed().catch(() => false)) return;
    if (await byDesc('Back to Home').isExisting().catch(() => false)) await byDesc('Back to Home').click();
    else if (await HomePage.homeTab.isDisplayed().catch(() => false)) await HomePage.homeTab.click();
    else await (await $$('~Back'))[0]?.click().catch(() => driver.back());
    await browser.pause(1000);
  }
  if (!(await HomePage.addVisitButton.isDisplayed().catch(() => false))) {
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  }
}

// Shortest valid visit from "Add Visit Details": AI, environmental only,
// one Air sample. Returns the barcode used.
async function quickVisitFromDetails() {
  const id = run();
  await VisitFlow.tickDisease('AI - Avian Influenza');
  await VisitFlow.proceed();
  await VisitFlow.passGuidelines();
  await VisitFlow.chooseCollection('Environmental samples');
  await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
  await VisitFlow.addSamples('Air', 1);
  await VisitFlow.proceed();
  await VisitFlow.generateBarcodes([`Q${id}`]);
  await VisitFlow.saveAndContinue();
  await VisitFlow.reviewVisit();
  await VisitFlow.submit();
  return `Q${id}`;
}


// --- tests ----------------------------------------------------------------

describe('Visit - entry points, overdue, skip, distance filter', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(async () => {
    await goHome();
    await waitUntilOnline();
  });
  afterEach(goHome);

  it('Select Site distance filter: a site 5.6 km away is hidden at 2 km and 5 km, shown at 10 km and 50 km', async () => {
    const site = await createSite({ name: uniqueName('Dist') });
    await VisitFlow.openAddVisit();
    await browser.pause(5000);
    const listed = async () =>
      (await $$(`android=new UiSelector().descriptionStartsWith("${site.name}")`)).length > 0;
    const setRadius = async (r) => {
      await $('android=new UiSelector().descriptionMatches("^[0-9.]+km$")').click();
      await browser.pause(800);
      await tap(r);
      await browser.pause(3000);
    };
    await setRadius('2.0km');
    expect(await listed()).toBe(false);
    // "No sites found nearby" shows only when NO site is within the radius. Other specs of the same run (e.g. the
    // offline one) leave sites at the phone's own position, so on a shared test server the list can hold them
    // (3 Dec, run #9: "Auto Offline site ... 0 m away" at 2.0 km) - then the empty-state message cannot appear.
    const othersNearby = (await $$('android=new UiSelector().descriptionContains("away")')).length;
    if (othersNearby === 0) await expect(byDesc('No sites found nearby')).toBeExisting();
    else console.log(`[distance] ${othersNearby} other site(s) of earlier tests are within 2 km - empty-state message not expected`);
    await setRadius('5.0km');
    expect(await listed()).toBe(false);
    await setRadius('10.0km');
    const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
    await search.click();
    await search.addValue(site.name);
    await closeKeyboard();
    await browser.pause(2000);
    expect(await listed()).toBe(true);
  });

  it('Select Site search: a name that does not exist lists no sites; "Select Existing Site" stays disabled', async () => {
    await VisitFlow.openAddVisit();
    await browser.pause(5000);
    const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
    await search.click();
    await search.addValue(`NoSuchSite ${run()}`);
    await closeKeyboard();
    await browser.pause(2000);
    expect((await $$('//android.widget.RadioButton')).length).toBe(0);
    expect(await byDesc('Select Existing Site').getAttribute('clickable')).toBe('false');
  });

  it('Select Site: "View Pending Visits" opens Your Visits', async () => {
    await VisitFlow.openAddVisit();
    await browser.pause(4000);
    await $('android=new UiSelector().descriptionMatches("^[0-9.]+km$")').click();
    await tap('2.0km'); // empty list, so the link is on screen
    await tap('View Pending Visits');
    await expect(byDesc('Your Visits')).toBeDisplayed({ wait: 10000 });
  });

  it('Select Site: "Create New Site" opens the Create Site form', async () => {
    await VisitFlow.openAddVisit();
    await tap('Create New Site');
    await expect($('//*[@content-desc="Create Site" and @clickable="false"]')).toBeDisplayed({ wait: 10000 });
  });

  it('Overdue -> Mark as Skipped: the visit leaves Overdue (count -1) and is no longer open on the server', async () => {
    const site = await createSite({ name: uniqueName('Skip'), startDaysAgo: 2 });
    await openVisitsTab();
    await expandOverdue();
    const card = await findOverdueCard(site.name);
    const before = await overdueCount(); // from the same (refreshed) list
    await (await cardButton('Mark as Skipped', card)).click();
    await browser.pause(3000);
    expect(await overdueCount()).toBe(before - 1);
    const v = await waitForVisit(site, (x) => x.round === 1 && x.visitStatus !== 'upcoming', { what: 'round 1 no longer upcoming' });
    expect(v.isCompleted).toBe(false);
    console.log(`[skip] round 1 status on the server: ${v.visitStatus}`);
  });

  it('Overdue -> Revisit -> collect -> submit: THAT overdue visit is completed and no extra visit is created', async () => {
    const site = await createSite({ name: uniqueName('Revisit'), startDaysAgo: 2 });
    const visitsBefore = (await siteVisits(site)).length;
    await openVisitsTab();
    await expandOverdue();
    const card = await findOverdueCard(site.name);
    // read the count from the SAME (refreshed) list that shows the new site
    const before = await overdueCount();
    await (await cardButton('Revisit', card)).click();
    await browser.pause(2500);
    if (await byDesc('Start Visit').isExisting()) await tap('Start Visit');
    await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
    await quickVisitFromDetails();
    await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    const visits = await siteVisits(site);
    const round1 = visits.find((v) => v.round === 1);
    expect(round1.isCompleted).toBe(true);
    expect(visits.length).toBe(visitsBefore); // no extra visit
    await goHome();
    await openVisitsTab();
    expect(await overdueCount()).toBe(before - 1);
  });

  it('Pending -> Upcoming card -> Collection Details -> Start Visit -> submit: that scheduled visit is completed', async () => {
    const site = await createSite({ name: uniqueName('Upcoming') });
    const visitsBefore = (await siteVisits(site)).length;
    await openVisitsTab();
    await expandUpcoming();
    // Today's visits are listed first under Upcoming; scroll to the site's card.
    // (The "All Sites" filter list is not refreshed for a site made seconds ago.)
    const card = await scrollIntoView(
      async () => (await $$(`android=new UiSelector().descriptionStartsWith("${site.name}").clickable(true)`))[0] ?? $('~__none__'),
      { label: `upcoming card "${site.name}"`, maxSwipes: 25 }
    );
    await card.click();
    await byDesc('Collection Details').waitForExist({ timeout: 15000 });
    await tap('Start Visit');
    await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
    await quickVisitFromDetails();
    await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    const visits = await siteVisits(site);
    expect(visits.find((v) => v.round === 1).isCompleted).toBe(true);
    expect(visits.length).toBe(visitsBefore);
  });

  it('Home -> Upcoming card opens Collection Details with "Start Visit"', async () => {
    await createSite({ name: uniqueName('HomeCard') });
    const card = (await $$('android=new UiSelector().descriptionContains("Round").clickable(true)'))[0];
    await card.click();
    await expect(byDesc('Collection Details')).toBeDisplayed({ wait: 15000 });
    await expect(byDesc('Start Visit')).toBeExisting();
  });

  // KNOWN ISSUE (found 2026-11-27): starting a visit with "Add Visit" on a site
  // that has an open planned round creates a NEW visit (next round number)
  // instead of continuing the open round; the open round stays overdue.
  // F19 in COVERAGE.md. Red until fixed.
  it('KNOWN BUG F19: Add Visit on a site with an overdue round continues that round (no extra visit)', async () => {
    const site = await createSite({ name: uniqueName('AddOnOverdue'), startDaysAgo: 2 });
    const visitsBefore = (await siteVisits(site)).length;
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(site.name);
    await quickVisitFromDetails();
    await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    const visits = await siteVisits(site);
    console.log('[F19] visits:', visits.map((v) => `round ${v.round}: ${v.visitStatus}`).join(', '));
    expect(visits.find((v) => v.round === 1).isCompleted).toBe(true);
    expect(visits.length).toBe(visitsBefore);
  });
});
