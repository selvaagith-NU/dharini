import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import CreateSitePage from '../pageobjects/create-site.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { resetApp } from '../support/app.js';
import { byDesc, closeKeyboard, controlBelow, scrollIntoView, typeInto, waitUntilOnline } from '../support/ui.js';
import { createSite, siteVisits, uniqueName, userId } from '../support/fixtures.js';
import { findSite } from '../support/api.js';
import { quickVisitFromDetails } from '../flows/visit.flow.js';

// Site Details -> ✏️ Edit Site (site details) and ✏️ next to "Collection
// Configuration" -> Update Collection Plan (address, collectors, plan).
// Every change is checked on the SERVER.
//
// Permissions (from the role_permissions table): collector AND
// collector-admin may update sites of their team, so both see the ✏️.
//
// NOTE: written from the app source; screen labels are confirmed with
// tools/explore-edit-site.explore.js (the staging APK is newer than the
// source on this branch).
const ADMIN = 'e2e-cadmin@example.com';
const COLLECTOR = 'e2e-collector@example.com';
const PROJECT = 'E2E-001';

async function serverSite(name) {
  return findSite({ email: ADMIN, projectCode: PROJECT, name });
}

async function openSiteDetails(name) {
  await HomePage.sitesTab.click();
  await expect(SitesPage.heading).toBeDisplayed({ wait: 20000 });
  await SitesPage.openSite(name);
  await byDesc('Site Details').waitForExist({ timeout: 20000 });
  await browser.pause(1500);
}

// ✏️ in the Site Details header.
async function headerPencil() {
  const { width, height } = await driver.getWindowSize();
  for (const c of await $$('//*[@clickable="true"]')) {
    const p = await c.getLocation().catch(() => null);
    const d = await c.getAttribute('content-desc').catch(() => '');
    if (p && p.y < height * 0.1 && p.x > width * 0.75 && (!d || d === 'null')) return c;
  }
  return null;
}

// ✏️ on the "Collection Configuration" row.
async function planPencil() {
  const cfg = await scrollIntoView(() => byDesc('Collection Configuration'), { label: '"Collection Configuration"' });
  const { y } = await cfg.getLocation();
  let pencil = null;
  let maxX = -1;
  for (const c of await $$('//*[@clickable="true"]')) {
    const p = await c.getLocation().catch(() => null);
    if (p && Math.abs(p.y - y) < 80 && p.x > maxX) {
      pencil = c;
      maxX = p.x;
    }
  }
  return pencil;
}

async function openEditSite(name) {
  await openSiteDetails(name);
  const pencil = await headerPencil();
  expect(pencil).not.toBeNull();
  await pencil.click();
  await byDesc('Edit Site').waitForExist({ timeout: 15000 });
  await browser.pause(1500); // the form fills itself from the server
}

async function openEditPlan(name) {
  await openSiteDetails(name);
  const pencil = await planPencil();
  expect(pencil).not.toBeNull();
  await pencil.click();
  await byDesc('Update Collection Plan').waitForExist({ timeout: 15000 });
  await browser.pause(1500);
}

async function setBelow(label, value) {
  await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
  await typeInto(await controlBelow(label), value);
}

async function pressUpdate() {
  await waitUntilOnline();
  await closeKeyboard();
  const btn = await scrollIntoView(() => byDesc('Update Site'), { label: '"Update Site"' });
  await btn.click();
}

const updatedMessage = () => $('android=new UiSelector().descriptionContains("Site updated successfully")');
const requiredMessage = () => $('android=new UiSelector().descriptionContains("Please fill all the required fields")');

describe('Sites - Edit Site and Update Collection Plan', () => {
  describe('as collector-admin', () => {
    before(async () => {
      await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
      await resetApp();
      await loginAs({ email: ADMIN, otp: process.env.TEST_OTP, projectCode: PROJECT });
    });
    afterEach(async () => {
      for (let i = 0; i < 4 && !(await HomePage.sitesTab.isDisplayed().catch(() => false)); i++) {
        await (await $$('~Back'))[0]?.click().catch(() => driver.back());
        await browser.pause(1000);
      }
    });

    it('Edit Site: every editable field is saved on the server', async () => {
      const site = await createSite({ name: uniqueName('Edit all') });
      const newName = uniqueName('Edited');
      await openEditSite(site.name);
      await setBelow('Name of Site', newName);
      await setBelow('No. of Workers', '42');
      await setBelow('Address', 'Brigade Road, Bengaluru');
      await setBelow('Pincode', '560025');
      await scrollIntoView(() => byDesc('Contact Details'), { label: '"Contact Details"' });
      await typeInto(await controlBelow('Name'), 'Edited Owner');
      await setBelow('Phone Number', '9876501234');
      await CreateSitePage.selectSiteType('Government');
      await CreateSitePage.selectConsent('No');
      await pressUpdate();
      await updatedMessage().waitForExist({ timeout: 20000 }).catch(() => {});

      let saved;
      await browser.waitUntil(async () => (saved = await serverSite(newName)) !== undefined, {
        timeout: 30000, timeoutMsg: `Renamed site "${newName}" not on the server`,
      });
      expect(saved.id).toBe(site.id);
      expect(Number(saved.workerNumber)).toBe(42);
      expect(saved.address).toBe('Brigade Road, Bengaluru');
      expect(String(saved.pinCode)).toBe('560025');
      expect(saved.siteOwnerName).toBe('Edited Owner');
      expect(String(saved.siteOwnerNumber)).toContain('9876501234');
      expect(String(saved.siteType).toLowerCase()).toBe('government');
      expect(String(saved.collectionConsent)).toBe('false');
    });

    it('Edit Site: an empty site name is refused and nothing changes', async () => {
      const site = await createSite({ name: uniqueName('Edit empty') });
      await openEditSite(site.name);
      await setBelow('Name of Site', '');
      await pressUpdate();
      const refused = await browser
        .waitUntil(async () => (await requiredMessage().isExisting()) || (await byDesc('Site name is required').isExisting()), { timeout: 8000 })
        .then(() => true, () => false);
      expect(refused).toBe(true);
      expect((await serverSite(site.name))?.id).toBe(site.id);
    });

    // Create Site refuses a 9-digit phone (S12); Edit Site's phone check is
    // commented out in the source.
    it('KNOWN BUG F38: Edit Site refuses an invalid contact phone (5 digits)', async () => {
      const site = await createSite({ name: uniqueName('Edit phone') });
      await openEditSite(site.name);
      await setBelow('Phone Number', '12345');
      await pressUpdate();
      await browser.pause(5000);
      const saved = await serverSite(site.name);
      console.log(`[F38] contact phone on the server after saving "12345": ${saved?.siteOwnerNumber}`);
      expect(String(saved?.siteOwnerNumber ?? '')).not.toBe('12345');
    });

    // The plan editor's collector picker in the source is single-choice and
    // sends one collector; a 3-collector site must keep all three.
    it('Update Collection Plan on a 3-collector site keeps ALL collectors', async () => {
      const three = ['e2e-collector@example.com', 'e2e-collector2@example.com', 'e2e-collector3@example.com'];
      const site = await createSite({ name: uniqueName('Plan 3 coll'), collectors: three, interval: 7, days: ['Monday'], durationMonths: 2 });
      await openEditPlan(site.name);
      await CreateSitePage.setDuration('3'); // a small, real change
      await pressUpdate();
      await updatedMessage().waitForExist({ timeout: 20000 }).catch(() => {});
      await browser.pause(3000);
      const saved = await serverSite(site.name);
      const ids = (saved.collectionCollectors ?? []).map((c) => c.id).sort();
      console.log(`[F39] collectors after update: ${ids.length}`);
      expect(ids).toEqual((await Promise.all(three.map(userId))).sort());
    });

    it('Update Collection Plan: Weekly → Daily regenerates the future visits (every day)', async () => {
      const site = await createSite({ name: uniqueName('Plan weekly'), interval: 7, days: ['Monday'], durationMonths: 1 });
      await openEditPlan(site.name);
      await CreateSitePage.selectFrequency('Daily');
      await pressUpdate();
      await updatedMessage().waitForExist({ timeout: 20000 }).catch(() => {});
      let visits = [];
      await browser.waitUntil(async () => {
        const s = await serverSite(site.name);
        visits = await siteVisits({ ...site, ...s });
        return Number(s.collectionFrequencyInterval) === 1;
      }, { timeout: 30000, timeoutMsg: 'Plan did not change to Daily on the server' });
      const days = visits.filter((v) => !v.isCompleted).map((v) => String(v.visitScheduledAt).slice(0, 10)).sort();
      console.log(`[plan] after Daily: ${days.length} open visits, first ${days.slice(0, 5).join(' ')}`);
      for (let i = 1; i < Math.min(days.length, 10); i++) {
        expect((Date.parse(days[i]) - Date.parse(days[i - 1])) / 86400000).toBe(1);
      }
    });

    // E6 edge case: change the plan AFTER a round was completed. The done
    // round must keep its number and its samples.
    it('Edge E6: changing the plan after Round 1 is done keeps Round 1 completed with its sample', async () => {
      // The admin is the FIRST (primary) collector: planned visits belong to
      // them, so their start-day Add Visit fills Round 1.
      const site = await createSite({ name: uniqueName('Plan after visit'), interval: 1, durationMonths: 1, collectors: [ADMIN, 'e2e-collector2@example.com'] });
      // Round 1 today via Add Visit (start day -> fills Round 1)
      await HomePage.homeTab.click();
      await VisitFlow.openAddVisit();
      await VisitFlow.chooseExistingSite(site.name);
      const barcode = await quickVisitFromDetails();
      await browser.waitUntil(async () => (await siteVisits(site)).some((v) => v.isCompleted), { timeout: 30000 });
      await byDesc('Back to Home').click().catch(() => {});

      await openEditPlan(site.name);
      await CreateSitePage.selectFrequency('Weekly');
      await CreateSitePage.toggleDay('Friday');
      await pressUpdate();
      await updatedMessage().waitForExist({ timeout: 20000 }).catch(() => {});
      await browser.pause(4000);
      const visits = await siteVisits(site);
      const done = visits.filter((v) => v.isCompleted);
      console.log(`[E6] after plan change: ${visits.map((v) => `R${v.round} ${String(v.visitScheduledAt).slice(0, 10)} ${v.isCompleted ? 'DONE' : v.visitStatus}`).join(' | ')}`);
      expect(done.length).toBe(1);
      expect(done[0].round).toBe(1);
      expect((done[0].samples ?? []).map((s) => s.barcode)).toContain(barcode);
    });

    it('Update Collection Plan: Duration 0 is refused', async () => {
      const site = await createSite({ name: uniqueName('Plan dur0'), interval: 7, days: ['Monday'], durationMonths: 1 });
      await openEditPlan(site.name);
      await CreateSitePage.setDuration('0');
      await pressUpdate();
      const refused = await browser
        .waitUntil(async () => (await requiredMessage().isExisting()) || (await $('android=new UiSelector().descriptionContains("at least 1")').isExisting()), { timeout: 8000 })
        .then(() => true, () => false);
      expect(refused).toBe(true);
      expect(Number((await serverSite(site.name)).collectionDuration)).toBe(30);
    });
  });

  describe('as a plain collector (may update sites of the team)', () => {
    before(async () => {
      await resetApp();
      await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    });

    it('sees ✏️ on Site Details and can rename a site assigned to them', async () => {
      const site = await createSite({ name: uniqueName('Coll edit'), collectors: [COLLECTOR] });
      const newName = uniqueName('Coll edited');
      await openEditSite(site.name);
      await setBelow('Name of Site', newName);
      await pressUpdate();
      await browser.waitUntil(async () => (await serverSite(newName)) !== undefined, { timeout: 30000, timeoutMsg: 'Collector could not rename the site' });
    });
  });
});
