import { execFileSync } from 'node:child_process';
import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import TeamPage from '../pageobjects/team.page.js';
import { resetApp } from '../support/app.js';
import { byDesc, scrollIntoView } from '../support/ui.js';
import { teamMembers } from '../support/fixtures.js';

// Team tab ("Team Progress") for the two roles, checked against the server.
//
//  - collector-admin sees the ⚙️ manage icon; a plain collector does not
//  - Manage: TOTAL MEMBERS and every member's site count match the server
//  - Activity: OVERDUE / PENDING / COMPLETED cards and the Overview periods
//  - Remove Members: select mode, "N Selected", cancel; the delete button
//    does nothing (F17)
//  - members are listed by first name only (F37)
const ADMIN = 'e2e-cadmin@example.com';
const COLLECTOR = 'e2e-collector@example.com';
const PROJECT = 'E2E-001';

async function loginFresh(email) {
  await resetApp();
  await loginAs({ email, otp: process.env.TEST_OTP, projectCode: PROJECT });
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
}

describe('Team', () => {
  describe('as collector-admin', () => {
    before(async () => loginFresh(ADMIN));
    beforeEach(async () => TeamPage.open());

    it('shows the ⚙️ manage icon and both tabs (Activity, Manage)', async () => {
      expect(await TeamPage.settingsIcon()).not.toBeNull();
      await expect($('//*[starts-with(@content-desc,"Activity") and contains(@content-desc,"Tab ")]')).toBeExisting();
      await expect($('//*[starts-with(@content-desc,"Manage") and contains(@content-desc,"Tab ")]')).toBeExisting();
    });

    it('Manage: TOTAL MEMBERS equals the number of team members on the server', async () => {
      const server = await teamMembers(ADMIN);
      await TeamPage.tab('Manage');
      await browser.saveScreenshot('./screenshots/team-manage.png');
      const shown = await TeamPage.totalMembers();
      console.log(`[team] TOTAL MEMBERS shown ${shown}, server ${server.total}`);
      expect(shown).toBe(server.total);
    });

    it('Manage: every member is listed with their Sites count as on the server ("None" for 0)', async () => {
      const server = await teamMembers(ADMIN);
      await TeamPage.tab('Manage');
      const rows = await TeamPage.members();
      console.log('[team] rows:', JSON.stringify(rows));
      for (const m of server.members) {
        const full = `${m.firstName} ${m.lastName}`;
        const row = rows.find((r) => r.name === full || (full.startsWith(r.name.replace(/…$/, '')) && r.name.endsWith('…')));
        expect(row).toBeDefined();
        expect(row.sites).toBe(m.siteCount);
      }
    });

    // The older source showed first names only; the staging APK shows full
    // names (checked 2026-11-30), so suspected F37 is NOT a bug.
    it('Manage: members are listed by FULL name (two people with the same first name can be told apart)', async () => {
      const server = await teamMembers(ADMIN);
      await TeamPage.tab('Manage');
      const names = (await TeamPage.members()).map((r) => r.name);
      for (const m of server.members) {
        const full = `${m.firstName} ${m.lastName}`;
        expect(names.some((n) => n === full || (n.endsWith('…') && full.startsWith(n.slice(0, -1))))).toBe(true);
      }
    });

    it('Activity: OVERDUE, PENDING and COMPLETED cards show numbers; Overview offers This week / This month / 3 Months', async () => {
      await TeamPage.tab('Activity');
      for (const label of ['OVERDUE', 'PENDING', 'COMPLETED']) {
        const n = await TeamPage.numberFor(label);
        console.log(`[team] ${label}: ${n}`);
        expect(n).toBeGreaterThanOrEqual(0);
      }
      await expect(byDesc('Track Weekly Activity')).toBeExisting();
      await expect(byDesc('Overview')).toBeExisting();
      await (await $$('android=new UiSelector().descriptionMatches("This week|This month|3 Months")'))[0].click();
      await browser.pause(800);
      for (const p of ['This week', 'This month', '3 Months']) expect((await $$(`~${p}`)).length).toBeGreaterThan(0);
      await driver.back();
    });

    it('Remove Members: ⚙️ → "Remove Members" → select one → "1 Selected"; ✕ cancels', async () => {
      await TeamPage.tab('Manage');
      await (await TeamPage.settingsIcon()).click();
      await byDesc('Remove Members').waitForExist({ timeout: 10000 });
      await byDesc('Remove Members').click();
      await browser.pause(1200);
      await TeamPage.tickMember('E2E Multi');
      await expect($('android=new UiSelector().descriptionContains("1 Selected")')).toBeExisting({ wait: 5000 });
      // ✕ on the "1 Selected" bar cancels (icons are not separate elements)
      const selectedBars = async () => (await $$('android=new UiSelector().descriptionContains("Selected")')).length;
      await TeamPage.tapSelectionBar('close');
      // on the slower CI emulator the bar needs longer to go (3 Dec, run #9: still there after 0.8 s, twice): wait for it,
      // and if the first tap did not register, tap the ✕ once more
      await browser.waitUntil(async () => (await selectedBars()) === 0, { timeout: 6000, interval: 500 }).catch(() => {});
      if ((await selectedBars()) > 0) {
        await TeamPage.tapSelectionBar('close');
        await browser.waitUntil(async () => (await selectedBars()) === 0, { timeout: 6000, interval: 500 }).catch(() => {});
      }
      expect(await selectedBars()).toBe(0);
    });

    // team.dart: the delete button only clears the selection - no server call.
    it('KNOWN BUG F17: Remove Members → select → delete really removes the member', async () => {
      const before = await teamMembers(ADMIN);
      await TeamPage.tab('Manage');
      await (await TeamPage.settingsIcon()).click();
      await byDesc('Remove Members').click();
      await browser.pause(1200);
      // Remove e2e-lockout (only the OTP-lockout login test uses it), never a
      // user the other tests depend on. Its checkbox is on its row.
      await TeamPage.tickMember('E2E Lockout');
      await TeamPage.tapSelectionBar('delete');
      await browser.pause(3000);
      const after = await teamMembers(ADMIN);
      console.log(`[F17] members before ${before.total}, after delete ${after.total}`);
      if (after.total < before.total) {
        // the delete really worked - put the test team back
        execFileSync('node', ['e2e-backend/seed.mjs'], { stdio: 'inherit' });
      }
      expect(after.total).toBe(before.total - 1);
    });
  });

  describe('as a plain collector', () => {
    before(async () => loginFresh(COLLECTOR));

    it('does NOT show the ⚙️ manage icon (cannot remove members)', async () => {
      await TeamPage.open();
      expect(await TeamPage.settingsIcon()).toBeNull();
    });

    it('sees the same team: TOTAL MEMBERS matches the server', async () => {
      await TeamPage.open();
      await TeamPage.tab('Manage');
      expect(await TeamPage.totalMembers()).toBe((await teamMembers(COLLECTOR)).total);
    });
  });
});
