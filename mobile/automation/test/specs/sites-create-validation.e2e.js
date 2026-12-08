import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import CreateSitePage, { MESSAGES } from '../pageobjects/create-site.page.js';
import { resetApp } from '../support/app.js';
import { scrollIntoView, waitUntilOnline } from '../support/ui.js';

// Create Site - NEGATIVE and EDGE cases. Expected messages come from the
// app's own validation (mobile/lib/views/sites/create_site.dart and
// utils/collection_plan_edit.dart on the multiple-collector branch).
//
// Every test starts on a fresh, empty form and, at the end, leaves the form
// WITHOUT saving; the site count is checked so no test creates a site by
// accident.
const ADMIN = 'e2e-cadmin@example.com';
const unique = (label) => `Auto ${label} ${Date.now().toString(36).toUpperCase()}`;
// Invalid names must also be NEW each run: if the name already exists the
// server rejects it as a duplicate, and the test would check the wrong rule.
const rand = (n) => Math.floor(Math.random() * n);
const twoCharName = () => String.fromCharCode(65 + rand(26)) + rand(10); // e.g. "K7"
const spacesName = () => ' '.repeat(3 + (Math.floor(Date.now() / 1000) % 50));
const C2 = 'E2E CollectorTwo';

async function expectMessage(text) {
  await scrollIntoView(() => CreateSitePage.message(text), { label: `the message "${text}"` });
}

// A blocked submit must NOT save. Checking "still on the form" right after
// tapping is not enough - the form stays visible while a save is running - so
// wait a few seconds and fail if the app moves to the Sites list (= saved).
async function expectStillOnForm() {
  const saved = await browser
    .waitUntil(async () => SitesPage.heading.isDisplayed().catch(() => false), { timeout: 6000, interval: 500 })
    .then(
      () => true,
      () => false
    );
  if (saved) throw new Error('The form was SAVED - the app accepted the invalid input and showed the Sites list');
  await expect(CreateSitePage.title).toBeDisplayed();
}

describe('Create Site - validation and edge cases', () => {
  let countBefore;

  before(async () => {
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
    await resetApp();
    await loginAs({ email: ADMIN, otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
  });

  beforeEach(async () => {
    await HomePage.sitesTab.click();
    await expect(SitesPage.heading).toBeDisplayed();
    await waitUntilOnline();
    countBefore = await SitesPage.totalSites();
    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
  });

  afterEach(async () => {
    // Get back to the Sites list without saving. If anything is stuck (a list
    // left open, a dialog...), press Back a few times; if that still does not
    // work, restart the app and log in again, so ONE failing test can never
    // block the tests after it.
    // First choice: the app's own back arrow (Android's system Back on this
    // form behaves differently - see the "system Back" test below).
    if (await CreateSitePage.backButton.isDisplayed().catch(() => false)) {
      await CreateSitePage.backButton.click();
      await browser.pause(800);
    }
    for (let i = 0; i < 4; i++) {
      if (await SitesPage.heading.isDisplayed().catch(() => false)) return;
      if (await HomePage.sitesTab.isDisplayed().catch(() => false)) {
        await HomePage.sitesTab.click();
        await browser.pause(800);
        continue;
      }
      await driver.back();
      await browser.pause(800);
    }
    if (await SitesPage.heading.isDisplayed().catch(() => false)) return;
    console.log('[cleanup] could not get back to Sites - restarting the app');
    await driver.activateApp('com.example.es_platform_mobile').catch(() => {});
    await resetApp();
    await loginAs({ email: ADMIN, otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
  });

  // ---------- NEGATIVE: required fields ----------

  it('submitting an EMPTY form is blocked and lists the required fields', async () => {
    await CreateSitePage.submit();
    // The red pop-up disappears after a few seconds, so check it straight away.
    await expect(CreateSitePage.message(MESSAGES.fillRequired)).toBeExisting({ wait: 3000 });
    await expectStillOnForm();
    await expectMessage('Site name is required');
    await expectMessage('At least one disease selection is required');
    await expectMessage('Site type is required');
    await expectMessage('Address is required');
    await expectMessage('State is required');
    await expectMessage('Pincode is required');
    await expectMessage('Need to assign at least 1 collector');
    await expectMessage('Collection duration is required');
  });

  it('no collector selected is blocked: "Need to assign at least 1 collector"', async () => {
    await CreateSitePage.fillRequired({ name: unique('NoCol'), collectors: [] });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Need to assign at least 1 collector');
  });

  it('adding a collector and then REMOVING it is blocked the same way', async () => {
    await CreateSitePage.fillRequired({ name: unique('RemCol'), collectors: [C2] });
    await CreateSitePage.removeCollector(C2);
    await expect(CreateSitePage.collectorChip(C2)).not.toBeExisting();
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Need to assign at least 1 collector');
  });

  it('a disease is required: "At least one disease selection is required"', async () => {
    await CreateSitePage.fillRequired({ name: unique('NoDis'), diseases: [], farmType: null, subType: null });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('At least one disease selection is required');
  });

  it('a disease without a farm type is blocked: "Farm type is required"', async () => {
    await CreateSitePage.fillRequired({ name: unique('NoFarm'), farmType: null, subType: null });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Farm type is required');
  });

  it('a state without a district is blocked: "District is required"', async () => {
    await CreateSitePage.fillRequired({ name: unique('NoDist'), district: null });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('District is required');
  });

  it('no collection day is blocked', async () => {
    await CreateSitePage.fillRequired({ name: unique('NoDay'), days: [] });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage(MESSAGES.selectOneDay);
  });

  // ---------- NEGATIVE: invalid values ----------

  it('a 9-digit phone number is blocked: "Enter a valid 10-digit phone number"', async () => {
    await CreateSitePage.fillRequired({ name: unique('Phone9') });
    await CreateSitePage.setPhone('987654321');
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Enter a valid 10-digit phone number');
  });

  it('an 11-digit phone number is blocked (or cut to 10 digits)', async () => {
    await CreateSitePage.fillRequired({ name: unique('Phone11') });
    await CreateSitePage.setPhone('98765432101');
    await CreateSitePage.submit();
    // The app must refuse 11 digits with its message. Saving would be the bug. Decide by what the app DID (moved to
    // the Sites list = saved), not by an instant title check: on CI (run #9, 3 Dec) the title check said "not on the
    // form" while the form was still there showing "Please fill all the required fields" - a fill problem, not a phone result.
    const saved = await browser.waitUntil(async () => SitesPage.heading.isDisplayed().catch(() => false), { timeout: 6000, interval: 500 }).then(() => true, () => false);
    if (saved) throw new Error('An 11-digit phone number was accepted - check if the field limits input to 10 digits');
    if (await CreateSitePage.message('Please fill all the required fields').isExisting().catch(() => false)) {
      throw new Error('TEST SETUP: a required field did not get filled ("Please fill all the required fields") - the phone rule was not reached');
    }
    await expectMessage('Enter a valid 10-digit phone number');
  });

  it('duration 0 months is blocked: "Enter the duration in whole months, at least 1"', async () => {
    await CreateSitePage.fillRequired({ name: unique('Dur0'), duration: '0' });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Enter the duration in whole months, at least 1');
  });

  // ---------- EDGE: name rules ----------
  // The app's name rule (ValidationHelper.validateName) says: at least 3
  // characters; letters, numbers and spaces only. These tests check the form
  // really enforces it on submit.
  //
  // KNOWN BUG (found 2026-11-25): all three names below are SAVED today - the
  // Create Site form only checks that the name is not empty. These tests stay
  // red until the app is fixed; do not "fix" them by changing the expectation.
  // Each run uses NEW names, so the server's duplicate-name rule is not hit.

  it('KNOWN BUG F1: a 2-character site name is rejected', async () => {
    await CreateSitePage.fillRequired({ name: twoCharName() });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Name must be at least 3 characters');
  });

  it('KNOWN BUG F1: a site name with special characters is rejected', async () => {
    await CreateSitePage.fillRequired({ name: `Site @#$% ${rand(100000)}` });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Name can only contain letters, numbers, and spaces');
  });

  it('KNOWN BUG F1: a name of only spaces is rejected', async () => {
    await CreateSitePage.fillRequired({ name: spacesName() });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('Site name is required');
  });

  // ---------- EDGE: dynamic form behaviour ----------

  it('farm type options follow the chosen diseases (AI shows Poultry Farm; FMD only does not)', async () => {
    await CreateSitePage.toggleDisease('AI');
    await expect(CreateSitePage.farmType('Poultry Farm')).toBeExisting();
    await CreateSitePage.toggleDisease('AI'); // un-select AI
    await CreateSitePage.toggleDisease('FMD');
    await expect(CreateSitePage.farmType('Cattle Farm')).toBeExisting();
    await expect(CreateSitePage.farmType('Poultry Farm')).not.toBeExisting();
  });

  it('the same collector cannot be added twice', async () => {
    await CreateSitePage.addCollectors([C2]);
    await scrollIntoView(() => CreateSitePage.addAnotherCollectorHint, { label: '"Add another collector"' });
    await (await CreateSitePage.addAnotherCollectorHint).click();
    const search = await $('//android.widget.EditText[@hint="Search..."]');
    await search.waitForDisplayed({ timeout: 10000 });
    await search.addValue('CollectorTwo');
    await browser.pause(500);
    // Either C2 is no longer offered, or picking it again keeps ONE chip.
    const option = await $(`//android.widget.Button[@content-desc="${C2}"]`);
    if (await option.isExisting()) {
      await option.click();
      await browser.pause(500);
      if (await $('//android.widget.EditText[@hint="Search..."]').isExisting()) await driver.back();
      const chips = await $$(`~${C2}`);
      expect(chips.length).toBe(1);
    } else {
      await driver.back();
    }
  });

  // ---------- EDGE: duplicate name ----------
  // The server refuses a second site with the same name in a project
  // ("A site named ... already exists"). The app should tell the user.
  //
  // KNOWN BUG (found 2026-11-25): the app treats the refusal like "no
  // internet": it saves the site OFFLINE on the phone, shows success, and keeps
  // retrying the upload in the background - the site never reaches the server.
  it('KNOWN BUG F8: a DUPLICATE site name is refused with a clear message (not saved offline)', async () => {
    const name = unique('Dup');
    await CreateSitePage.fillRequired({ name });
    await CreateSitePage.submit();
    await expect(SitesPage.heading).toBeDisplayed({ wait: 30000 }); // first one is fine

    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
    await CreateSitePage.fillRequired({ name });
    await CreateSitePage.submit();
    await expectStillOnForm();
    await expectMessage('already exists');
  });

  // ---------- EDGE: Android system Back ----------
  it("KNOWN BUG F9: Android's system Back on the form returns to the Sites list (does not close the app)", async () => {
    await CreateSitePage.setSiteName(unique('SysBack'));
    await driver.back(); // closes the keyboard if it is open
    if (await CreateSitePage.title.isDisplayed().catch(() => false)) await driver.back();
    await browser.pause(1500);
    const state = await driver.queryAppState('com.example.es_platform_mobile');
    // 4 = running in the foreground
    if (state !== 4) throw new Error("Android's Back on Create Site CLOSED the app instead of going back");
    await expect(SitesPage.heading).toBeDisplayed({ wait: 5000 });
  });

  it('leaving the form with Back does NOT create a site', async () => {
    await CreateSitePage.fillRequired({ name: unique('Back') });
    // afterEach presses Back; here we just check the count afterwards.
    await CreateSitePage.backButton.click();
    await browser.pause(800);
    if (!(await SitesPage.heading.isDisplayed().catch(() => false))) await HomePage.sitesTab.click();
    expect(await SitesPage.totalSites()).toBe(countBefore);
  });
});
