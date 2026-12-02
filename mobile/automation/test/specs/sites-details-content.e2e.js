import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import SiteDetailsPage from '../pageobjects/site-details.page.js';
import { resetApp } from '../support/app.js';
import { readWholeScreen, sectionOf, waitUntilOnline } from '../support/ui.js';
import { createSite, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, recoverToHome } from '../flows/visit.flow.js';

// Site Details: does it SHOW every field the site was saved with? Added
// 2026-11-30 (screens that were driven through but whose content was never
// checked). One site with every field filled, made through the API, opened
// by an assigned collector; the screen is read top to bottom once.
const OWNER = { name: 'Ravi Kumar', phone: '9876543210' };
const WORKERS = 12;
const COMMENT = 'auto site details comment';
const DAYS = ['Monday', 'Thursday'];
const C3 = 'e2e-collector3@example.com';

let site;
let text = '';

describe('Site Details - shows what the site was saved with', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    site = await createSite({
      name: uniqueName('Details'),
      disease: 'AI',
      collectors: [COLLECTOR, C3],
      interval: 7,
      days: DAYS,
      durationMonths: 3,
      siteOwnerName: OWNER.name,
      extra: { siteOwnerNumber: OWNER.phone, workerNumber: WORKERS, comment: COMMENT },
    });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await waitUntilOnline();
    await HomePage.sitesTab.click();
    await SitesPage.openSite(site.name);
    await expect(SiteDetailsPage.title).toBeDisplayed({ wait: 15000 });
    await browser.saveScreenshot('./screenshots/site-details-top.png');
    text = await readWholeScreen();
    console.log(`[site details] ----\n${text}\n---- end`);
  });
  after(recoverToHome);

  it('name, farm type "Poultry Farm (Broiler)", address', async () => {
    expect(text).toContain(site.name);
    expect(text).toContain('Poultry Farm (Broiler)');
    expect(text).toContain('MG Road, Bengaluru');
  });

  it('Total Workers, owner\'s name and phone, comment', async () => {
    expect(sectionOf(text, 'Total Workers', 'Site Address') ?? '').toContain(String(WORKERS));
    const owner = sectionOf(text, "Owner's Contact") ?? '';
    expect(owner).toContain(OWNER.name);
    expect(owner).toContain(OWNER.phone);
    expect(text).toContain(COMMENT);
  });

  it('Plan Details: Weekly, the collection days, 3 months', async () => {
    const plan = sectionOf(text, 'Plan Details', 'Assigned Collectors') ?? '';
    console.log(`[site details] Plan Details: ${JSON.stringify(plan.trim())}`);
    expect(plan).toContain('Weekly');
    expect(plan.toLowerCase()).toContain(DAYS.join(', ').toLowerCase()); // case: see F52
    expect(plan).toContain('3 months');
  });

  // F53: the row is called "Day & Time" but only the days are shown.
  it('KNOWN BUG F53: "Day & Time" also shows the collection TIME (09:00)', async () => {
    const plan = sectionOf(text, 'Plan Details', 'Assigned Collectors') ?? '';
    expect(plan).toMatch(/0?9[:.]00|9\s?(AM|am)/);
  });

  it('Assigned Collectors lists both collectors (with e-mail)', async () => {
    const list = sectionOf(text, 'Assigned Collectors') ?? '';
    expect(list).toContain(COLLECTOR);
    expect(list).toContain(C3);
  });

  // F52: raw stored values are shown: ownership "private", days "monday, thursday".
  // (The two info cards list both labels first, then both values.)
  it('KNOWN BUG F52: Site Ownership and the days are shown as words ("Private", "Monday, Thursday"), not raw values', async () => {
    const lines = text.split('\n');
    console.log(`[F52] ownership shown: ${lines.includes('Private') ? 'Private' : lines.includes('private') ? 'private (raw)' : '(none)'}; days: ${lines.find((l) => /monday/i.test(l))}`);
    expect(lines).toContain('Private');
    expect(text).toContain(DAYS.join(', '));
  });

  it('KNOWN BUG F51: no empty "SITE CODE :" label', async () => {
    const line = text.split('\n').find((l) => l.includes('SITE CODE')) ?? '';
    console.log(`[F51] farm type line: ${JSON.stringify(line)}`);
    expect(line).not.toMatch(/SITE CODE\s*:\s*$/);
  });
});
