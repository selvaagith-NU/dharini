import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import CreateSitePage from '../pageobjects/create-site.page.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, scrollIntoView, waitUntilOnline } from '../support/ui.js';
import { waitForSiteOnServer } from '../support/api.js';
import { projectId, siteVisits, EMULATOR_GPS } from '../support/fixtures.js';

// Collection frequencies: a site is created IN THE APP with each frequency
// (Once, Daily, Weekly, Fortnightly, Monthly, Quarterly - the app has no
// Yearly), then the visits the server planned are checked against the plan:
//
//  - every visit lies between the start date and the end of the duration;
//  - a repeating plan always has a visit on its start date (documented rule
//    in backend site-collection.ts), the others fall on the chosen weekdays;
//  - Once: exactly one visit;
//  - Daily: a visit on EVERY chosen weekday - no gaps;
//  - Weekly / Fortnightly: 7 / 14 days apart;
//  - Monthly / Quarterly: one visit per month / every 3 months, same weekday.
const ADMIN = 'e2e-cadmin@example.com';
const PROJECT = 'E2E-001';
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const unique = (label) => `Auto Freq ${label} ${Date.now().toString(36).toUpperCase()}`;

const day = (iso) => String(iso).slice(0, 10); // 'YYYY-MM-DD' (dates are UTC midnight)
const weekday = (d) => DAY_NAMES[new Date(`${d}T00:00:00Z`).getUTCDay()];
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const monthIndex = (d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));

async function createInApp({ label, frequency, days, duration }) {
  const name = unique(label);
  await SitesPage.createSiteButton.click();
  await expect(CreateSitePage.title).toBeDisplayed();
  // frequency first: choosing it can change which day/duration fields show
  await CreateSitePage.fillRequired({ name, days: [], duration: null });
  await CreateSitePage.selectFrequency(frequency);
  for (const d of days) await CreateSitePage.toggleDay(d);
  if (duration !== null && (await byDesc('Duration').isExisting().catch(() => false))) await CreateSitePage.setDuration(duration);
  else if (duration !== null) {
    // Duration may be further down
    await CreateSitePage.setDuration(duration).catch((e) => console.log(`[freq] no Duration field for ${frequency}: ${e.message}`));
  }
  await browser.saveScreenshot(`./screenshots/frequency-${label}-filled.png`);
  await CreateSitePage.submit();
  await expect(SitesPage.heading).toBeDisplayed({ wait: 30000 });

  const site = await waitForSiteOnServer({ email: ADMIN, projectCode: PROJECT, name });
  const full = { ...site, projectId: await projectId(PROJECT) };
  let visits = [];
  await browser.waitUntil(async () => (visits = await siteVisits(full)).length > 0, {
    timeout: 30000, timeoutMsg: `No visits were planned for the ${frequency} site "${name}"`,
  });
  const dates = visits.map((v) => day(v.visitScheduledAt)).sort();
  const start = day(site.collectionStartDate);
  const end = site.collectionExpiryDate ? day(site.collectionExpiryDate) : null;
  console.log(`[freq] ${frequency} ${days.join('/')}: interval=${site.collectionFrequencyInterval} start=${start} end=${end} visits=${dates.length}: ${dates.slice(0, 12).join(' ')}`);
  return { site, visits, dates, start, end };
}

function expectWithinPlan({ dates, start, end }) {
  for (const d of dates) {
    expect(d >= start).toBe(true);
    if (end) expect(d <= end).toBe(true);
  }
  expect(new Set(dates).size).toBe(dates.length); // no duplicate days
}

// The visits after the start-date visit, all on the chosen weekdays.
function recurring({ dates, start }, days) {
  const rest = dates.filter((d) => d !== start);
  for (const d of rest) expect(days).toContain(weekday(d));
  return rest;
}

describe('Collection frequency - planned visits follow the plan', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: ADMIN, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });

  // Leave the Create Site form if a test stopped on it (Back, then confirm
  // leaving if the app asks).
  afterEach(async () => {
    for (let i = 0; i < 4 && (await CreateSitePage.title.isExisting().catch(() => false)); i++) {
      await (await $$('~Back'))[0]?.click().catch(() => driver.back());
      await browser.pause(1000);
      for (const word of ['Discard', 'Leave', 'Yes']) {
        if (await byDesc(word).isExisting().catch(() => false)) await byDesc(word).click();
      }
    }
    if ((await driver.queryAppState(APP_ID)) !== 4) await driver.activateApp(APP_ID);
  });

  beforeEach(async () => {
    await HomePage.sitesTab.click();
    await expect(SitesPage.heading).toBeDisplayed();
    await waitUntilOnline();
  });

  // Once: the app fixes the day to the start date's weekday and turns
  // Duration off, so the single visit is ON the start date.
  it('Once: exactly ONE visit, on the start date', async () => {
    const p = await createInApp({ label: 'Once', frequency: 'Once', days: [], duration: null });
    expect(Number(p.site.collectionFrequencyInterval)).toBe(0);
    expect(p.dates.length).toBe(1);
    expect(p.dates[0]).toBe(p.start);
  });

  // Daily: the app ticks all seven days and locks them.
  it('Daily: a visit EVERY day from start to end, no gaps', async () => {
    const p = await createInApp({ label: 'Daily', frequency: 'Daily', days: [], duration: '1' });
    expect(Number(p.site.collectionFrequencyInterval)).toBe(1);
    expectWithinPlan(p);
    expect(p.dates[0]).toBe(p.start);
    for (let i = 1; i < p.dates.length; i++) expect(daysBetween(p.dates[i - 1], p.dates[i])).toBe(1);
    expect(p.dates.length).toBe(daysBetween(p.start, p.end) + 1);
  });

  it('Daily: all seven days are ticked and cannot be unticked', async () => {
    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
    await CreateSitePage.selectFrequency('Daily');
    await scrollIntoView(() => CreateSitePage.dayCheckbox('Wednesday'), { label: 'day "Wednesday"' });
    for (const d of DAY_NAMES) {
      const b = await CreateSitePage.dayCheckbox(d);
      if (await b.isExisting()) expect(await b.getAttribute('checked')).toBe('true');
    }
    await CreateSitePage.toggleDay('Wednesday').catch(() => {});
    expect(await (await CreateSitePage.dayCheckbox('Wednesday')).getAttribute('checked')).toBe('true');
  });

  it('Weekly on Monday: the start day, then every Monday, 7 days apart', async () => {
    const p = await createInApp({ label: 'Weekly', frequency: 'Weekly', days: ['Monday'], duration: '2' });
    expect(Number(p.site.collectionFrequencyInterval)).toBe(7);
    expectWithinPlan(p);
    expect(p.dates).toContain(p.start);
    const rest = recurring(p, ['Monday']);
    expect(rest.length).toBeGreaterThanOrEqual(7);
    for (let i = 1; i < rest.length; i++) expect(daysBetween(rest[i - 1], rest[i])).toBe(7);
  });

  it('Weekly on Tuesday + Friday: both days every week', async () => {
    const p = await createInApp({ label: 'Weekly2', frequency: 'Weekly', days: ['Tuesday', 'Friday'], duration: '1' });
    expectWithinPlan(p);
    const rest = recurring(p, ['Tuesday', 'Friday']);
    const tue = rest.filter((d) => weekday(d) === 'Tuesday');
    const fri = rest.filter((d) => weekday(d) === 'Friday');
    expect(tue.length).toBeGreaterThanOrEqual(3);
    expect(fri.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < tue.length; i++) expect(daysBetween(tue[i - 1], tue[i])).toBe(7);
    for (let i = 1; i < fri.length; i++) expect(daysBetween(fri[i - 1], fri[i])).toBe(7);
  });

  it('Fortnightly on Thursday: the start day, then every other Thursday, 14 days apart', async () => {
    const p = await createInApp({ label: 'Fortnightly', frequency: 'Fortnightly', days: ['Thursday'], duration: '3' });
    expect(Number(p.site.collectionFrequencyInterval)).toBe(14);
    expectWithinPlan(p);
    expect(p.dates).toContain(p.start);
    const rest = recurring(p, ['Thursday']);
    expect(rest.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < rest.length; i++) expect(daysBetween(rest[i - 1], rest[i])).toBe(14);
  });

  it('Monthly on Monday: one visit per calendar month, always a Monday', async () => {
    const p = await createInApp({ label: 'Monthly', frequency: 'Monthly', days: ['Monday'], duration: '6' });
    expect(Number(p.site.collectionFrequencyInterval)).toBe(30);
    expectWithinPlan(p);
    expect(p.dates).toContain(p.start);
    const rest = recurring(p, ['Monday']);
    expect(rest.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < rest.length; i++) expect(monthIndex(rest[i]) - monthIndex(rest[i - 1])).toBe(1);
  });

  it('Quarterly on Friday: one visit every 3 months, always a Friday', async () => {
    const p = await createInApp({ label: 'Quarterly', frequency: 'Quarterly', days: ['Friday'], duration: '12' });
    expect(Number(p.site.collectionFrequencyInterval)).toBe(90);
    expectWithinPlan(p);
    expect(p.dates).toContain(p.start);
    const rest = recurring(p, ['Friday']);
    expect(rest.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < rest.length; i++) expect(monthIndex(rest[i]) - monthIndex(rest[i - 1])).toBe(3);
  });
});
