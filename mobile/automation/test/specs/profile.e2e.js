import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import ProfilePage from '../pageobjects/profile.page.js';
import { tapByLabel as tap } from '../pageobjects/visit-flow.page.js';
import { resetApp } from '../support/app.js';
import { byDesc, scrollIntoView } from '../support/ui.js';
import { profileOf, setName } from '../support/fixtures.js';
import { passProjectPickerIfShown } from '../flows/visit.flow.js';

// Profile tab: what it shows (checked against the server), Edit Profile
// (save, cancel, read-only fields, empty name), Change Language, Switch
// Project and Logout.
//
// Edits are made as e2e-phone (not used by the visit tests) and the name is
// put back after every test, through the API.
const PHONE_USER = 'e2e-phone@example.com';
const NO_PHONE_USER = 'e2e-collector2@example.com';
const MULTI_USER = 'e2e-multi@example.com';
const PROJECT = 'E2E-001';
const ORIGINAL = { first: 'E2E', last: 'Phone' };

async function loginFresh(email, projectCode = PROJECT) {
  await resetApp();
  await loginAs({ email, otp: process.env.TEST_OTP, projectCode });
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
}

describe('Profile', () => {
  describe('as a collector WITH a phone number (e2e-phone)', () => {
    before(async () => {
      await setName(PHONE_USER, ORIGINAL.first, ORIGINAL.last);
      await loginFresh(PHONE_USER);
    });
    afterEach(async () => {
      await setName(PHONE_USER, ORIGINAL.first, ORIGINAL.last); // always put the name back
      if (await byDesc('Edit Profile').isExisting().catch(() => false)) await ProfilePage.cancelEdit().catch(() => {});
      if (await byDesc('Change Language').isExisting().catch(() => false) && !(await byDesc('EMAIL-ID').isExisting().catch(() => false))) {
        await ProfilePage.back('Change Language').catch(() => driver.back());
      }
    });

    it('shows name, role, organisation (project), phone and email exactly as on the server', async () => {
      const me = await profileOf(PHONE_USER);
      await ProfilePage.open();
      await browser.saveScreenshot('./screenshots/profile-phone-user.png');
      expect(await ProfilePage.shows(`${me.firstName} ${me.lastName}`)).toBe(true);
      expect(await ProfilePage.shows(me.roles[0].role.name)).toBe(true);
      expect(await ProfilePage.valueUnder('WORKSPACE')).toBe('Legacy Workspace');
      expect(await ProfilePage.valueUnder('PROJECT')).toBe(me.project.name);
      expect(await ProfilePage.valueUnder('PHONE NUMBER')).toContain(me.contactNumber);
      expect(await ProfilePage.valueUnder('EMAIL-ID')).toBe(me.email);
      for (const item of ['Change Language', 'Switch Project', 'Logout']) await expect(byDesc(item)).toBeExisting();
    });

    // Staging (checked in its source 2026-11-30): Edit Profile has only First
    // Name and Last Name - organisation and phone cannot be changed here.
    it('Edit Profile: First and Last Name are pre-filled; organisation and phone are not editable here', async () => {
      await ProfilePage.open();
      await ProfilePage.openEdit();
      expect(await (await ProfilePage.editField('First Name')).getText()).toBe(ORIGINAL.first);
      expect(await (await ProfilePage.editField('Last Name')).getText()).toBe(ORIGINAL.last);
      expect(await byDesc('Organization Name').isExisting()).toBe(false);
      const editable = (await $$('//android.widget.EditText')).length;
      expect(editable).toBe(2);
      await ProfilePage.cancelEdit();
    });

    it('Edit Profile: Save Changes updates the name on screen AND on the server', async () => {
      const first = 'Auto';
      const last = `Edited${Date.now().toString(36).slice(-4)}`;
      await ProfilePage.open();
      await ProfilePage.openEdit();
      await ProfilePage.setEditField('First Name', first);
      await ProfilePage.setEditField('Last Name', last);
      await ProfilePage.saveEdit();
      await $('android=new UiSelector().descriptionContains("Profile updated successfully")').waitForExist({ timeout: 15000 }).catch(() => {});
      await byDesc('EMAIL-ID').waitForExist({ timeout: 15000 });
      await browser.pause(1500);
      expect(await ProfilePage.shows(`${first} ${last}`)).toBe(true);
      const me = await profileOf(PHONE_USER);
      expect(me.firstName).toBe(first);
      expect(me.lastName).toBe(last);
    });

    it('Edit Profile: Cancel throws the changes away (screen and server unchanged)', async () => {
      await ProfilePage.open();
      await ProfilePage.openEdit();
      await ProfilePage.setEditField('First Name', 'ShouldNotSave');
      await ProfilePage.cancelEdit();
      await byDesc('EMAIL-ID').waitForExist({ timeout: 10000 });
      expect(await ProfilePage.shows('ShouldNotSave')).toBe(false);
      expect((await profileOf(PHONE_USER)).firstName).toBe(ORIGINAL.first);
    });

    // Staging checks it ("First name is required" / "First name and last name
    // are required") - suspected F36 from the older source is NOT a bug.
    it('Edit Profile: an EMPTY first name is refused with a message and not saved', async () => {
      await ProfilePage.open();
      await ProfilePage.openEdit();
      await ProfilePage.setEditField('First Name', '');
      await ProfilePage.saveEdit();
      const refused = await browser
        .waitUntil(async () => (await $$('android=new UiSelector().descriptionContains("name is required")')).length > 0 ||
          (await $$('android=new UiSelector().descriptionContains("are required")')).length > 0, { timeout: 8000 })
        .then(() => true, () => false);
      await browser.saveScreenshot('./screenshots/profile-empty-first-name.png');
      expect(refused).toBe(true);
      expect((await profileOf(PHONE_USER)).firstName).toBe(ORIGINAL.first);
    });

    // changelanguage.dart: choosing a language only prints a debug line -
    // nothing is translated and the choice is not remembered.
    it('KNOWN BUG F34: Change Language - choosing हिंदी changes the app language (and is remembered)', async () => {
      await ProfilePage.open();
      await (await scrollIntoView(() => byDesc('Change Language'), { label: '"Change Language"' })).click();
      for (const lang of ['English', 'हिंदी', 'ಕನ್ನಡ', 'తెలుగు']) await expect(byDesc(lang)).toBeExisting({ wait: 10000 });
      await tap('हिंदी');
      await browser.pause(1000);
      await ProfilePage.back('Change Language');
      await byDesc('EMAIL-ID').waitForExist({ timeout: 10000 });
      const stillEnglish = (await byDesc('Change Language').isExisting()) && (await byDesc('Logout').isExisting());
      await browser.saveScreenshot('./screenshots/profile-after-hindi.png');
      // reopen: is हिंदी still the chosen one?
      await (await scrollIntoView(() => byDesc('Change Language'), { label: '"Change Language"' })).click();
      await browser.pause(1000);
      const radios = await $$('//android.widget.RadioButton');
      const checked = [];
      for (const r of radios) checked.push(await r.getAttribute('checked'));
      console.log(`[F34] after choosing हिंदी: screen still English = ${stillEnglish}; radio states = ${checked.join(',')}`);
      await ProfilePage.back('Change Language');
      expect(stillEnglish).toBe(false);
    });
  });

  describe('as a collector WITHOUT a phone number (e2e-collector2)', () => {
    before(async () => loginFresh(NO_PHONE_USER));

    // The older source showed '+91 ${contactNumber}' ("+91 null"); the staging APK
    // shows "—". Suspected F35 is therefore NOT a bug (checked 2026-11-30).
    it('a user WITHOUT a phone number sees "—" under PHONE NUMBER (not "+91 null")', async () => {
      const me = await profileOf(NO_PHONE_USER);
      expect(me.contactNumber ?? null).toBeNull();
      await ProfilePage.open();
      const shown = await ProfilePage.valueUnder('PHONE NUMBER');
      await browser.saveScreenshot('./screenshots/profile-no-phone.png');
      expect(shown).toBe('—');
      expect(shown).not.toContain('null');
    });
  });

  describe('Switch Project (e2e-multi: 3 projects in 2 workspaces)', () => {
    before(async () => loginFresh(MULTI_USER, 'E2E-001'));

    it('Switch Project -> another project -> Profile shows that project; switching back works', async () => {
      await ProfilePage.open();
      expect(await ProfilePage.valueUnder('PROJECT')).toBe('E2E Automation Project');
      await (await scrollIntoView(() => byDesc('Switch Project'), { label: '"Switch Project"' })).click();
      await byDesc('Select a project').waitForExist({ timeout: 15000 });
      await (await $$('android=new UiSelector().descriptionContains("E2E-002")'))[0].click();
      await browser.pause(3000);
      if (await byDesc('Get Started').isExisting().catch(() => false)) await byDesc('Get Started').click();
      await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
      await ProfilePage.open();
      const now = await ProfilePage.valueUnder('PROJECT');
      console.log(`[switch] PROJECT after switching to E2E-002: "${now}"`);
      expect(now).toBe('E2E Second Project');

      // and back
      await (await scrollIntoView(() => byDesc('Switch Project'), { label: '"Switch Project"' })).click();
      await byDesc('Select a project').waitForExist({ timeout: 15000 });
      await (await $$('android=new UiSelector().descriptionContains("E2E-001")'))[0].click();
      await browser.pause(3000);
      if (await byDesc('Get Started').isExisting().catch(() => false)) await byDesc('Get Started').click();
      await passProjectPickerIfShown();
      await ProfilePage.open();
      expect(await ProfilePage.valueUnder('PROJECT')).toBe('E2E Automation Project');
    });
  });

  describe('Logout', () => {
    before(async () => loginFresh(PHONE_USER));

    it('Logout returns to the Login screen; Back does not return into the app', async () => {
      await ProfilePage.logout();
      await expect($('~Send OTP')).toBeDisplayed();
      await driver.back();
      await browser.pause(1500);
      // must not land on Home again without logging in
      expect(await HomePage.addVisitButton.isExisting().catch(() => false)).toBe(false);
    });
  });
});
