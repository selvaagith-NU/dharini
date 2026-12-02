import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import CreateSitePage from '../pageobjects/create-site.page.js';
import SiteDetailsPage from '../pageobjects/site-details.page.js';
import { resetApp } from '../support/app.js';
import { waitUntilOnline } from '../support/ui.js';
import { waitForSiteOnServer } from '../support/api.js';

// Create Site - happy paths, as the collector-admin of project E2E-001.
// Every site gets a unique name, so runs never clash with earlier data.
const ADMIN = 'e2e-cadmin@example.com';
export const unique = (label) => `Auto ${label} ${Date.now().toString(36).toUpperCase()}`;

const C2 = { name: 'E2E CollectorTwo', email: 'e2e-collector2@example.com' };
const C3 = { name: 'E2E CollectorThree', email: 'e2e-collector3@example.com' };
const C1 = { name: 'E2E Collector', email: 'e2e-collector@example.com' };

// The SERVER must have the site with exactly these collectors - the list on
// the phone alone is not proof (offline saves show there too).
async function expectOnServer(name, collectors) {
  const site = await waitForSiteOnServer({ email: ADMIN, projectCode: 'E2E-001', name });
  const emails = (site.collectionCollectors ?? []).map((c) => c.email).sort();
  expect(emails).toEqual(collectors.map((c) => c.email).sort());
  return site;
}

describe('Create Site - positive', () => {
  before(async () => {
    // Bengaluru, so "current location" is in India like real users.
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
    await resetApp();
    await loginAs({ email: ADMIN, otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
  });

  beforeEach(async () => {
    await HomePage.sitesTab.click();
    await expect(SitesPage.heading).toBeDisplayed();
    await waitUntilOnline();
  });

  it('creates a site with ONE collector; it appears in the list and the count goes up by 1', async () => {
    const name = unique('One');
    const before = await SitesPage.totalSites();

    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
    await CreateSitePage.fillRequired({ name, collectors: [C2.name] });
    await CreateSitePage.submit();

    await expect(SitesPage.heading).toBeDisplayed({ wait: 30000 });
    await expect(SitesPage.siteCard(name)).toBeExisting({ wait: 15000 });
    expect(await SitesPage.totalSites()).toBe(before + 1);
    await expectOnServer(name, [C2]);

    await SitesPage.openSite(name);
    await expect(SiteDetailsPage.title).toBeDisplayed();
    await SiteDetailsPage.expectCollectorListed(C2.email);
    await SiteDetailsPage.goBack();
  });

  it('creates a site with SEVERAL collectors; Site Details lists every one of them', async () => {
    const name = unique('Multi');
    await SitesPage.createSiteButton.click();
    await CreateSitePage.fillRequired({ name, collectors: [C1.name, C2.name, C3.name] });
    await CreateSitePage.submit();

    await expect(SitesPage.heading).toBeDisplayed({ wait: 30000 });
    await expectOnServer(name, [C1, C2, C3]);
    await SitesPage.openSite(name);
    await expect(SiteDetailsPage.title).toBeDisplayed();
    for (const c of [C1, C2, C3]) await SiteDetailsPage.expectCollectorListed(c.email);
    await SiteDetailsPage.goBack();
  });

  it('creates a site with every OPTIONAL field filled (workers, contact, phone, comments)', async () => {
    const name = unique('Full');
    await SitesPage.createSiteButton.click();
    await CreateSitePage.fillRequired({ name, collectors: [C3.name] });
    await CreateSitePage.setWorkers('25');
    await CreateSitePage.setContactName('Ravi Kumar');
    await CreateSitePage.setPhone('9876543210');
    await CreateSitePage.setComments('Created by automation - all optional fields');
    await CreateSitePage.submit();

    await expect(SitesPage.heading).toBeDisplayed({ wait: 30000 });
    await expect(SitesPage.siteCard(name)).toBeExisting({ wait: 15000 });
    const site = await expectOnServer(name, [C3]);
    expect(String(site.workerNumber)).toBe('25');
    expect(site.siteOwnerName).toBe('Ravi Kumar');
    expect(String(site.siteOwnerNumber)).toContain('9876543210');
    expect(site.comment).toBe('Created by automation - all optional fields');
  });

  it('creates an FMD site (Cattle Farm, Government, consent No, two collection days)', async () => {
    const name = unique('FMD');
    await SitesPage.createSiteButton.click();
    await CreateSitePage.fillRequired({
      name,
      diseases: ['FMD'],
      farmType: 'Cattle Farm',
      subType: null,
      siteType: 'Government',
      consent: 'No',
      collectors: [C2.name],
      days: ['Tuesday', 'Friday'],
      duration: '3',
    });
    await CreateSitePage.submit();

    await expect(SitesPage.heading).toBeDisplayed({ wait: 30000 });
    await expect(SitesPage.siteCard(name)).toBeExisting({ wait: 15000 });
    const site = await expectOnServer(name, [C2]);
    expect(site.farmType).toBe('cattle_farm');
    expect(String(site.siteType).toLowerCase()).toBe('government');
    expect(String(site.collectionConsent)).toBe('false');
  });
});
