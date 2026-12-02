// EXPLORER: run TeamPage.open() for the admin and report what it sees.
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';
import TeamPage from '../test/pageobjects/team.page.js';
import { resetApp } from '../test/support/app.js';

describe('PROBE team open', () => {
  it('admin', async () => {
    await resetApp();
    await loginAs({ email: 'e2e-cadmin@example.com', otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
    await HomePage.addVisitButton.waitForDisplayed({ timeout: 30000 });
    const sel = '//*[starts-with(@content-desc,"Activity") and contains(@content-desc,"Tab ")]';
    await HomePage.teamTab.click();
    await browser.pause(4000);
    console.log('PROBE $$ count:', (await $$(sel)).length);
    for (const s of [
      'android=new UiSelector().descriptionMatches("(?s)Activity.*Tab 1 of 2")',
      'android=new UiSelector().descriptionStartsWith("Activity")',
      'android=new UiSelector().descriptionContains("Tab 1 of 2")',
      '//*[contains(@content-desc,"Tab 1 of 2")]',
    ]) console.log('PROBE', s, '->', (await $$(s)).length);
    try {
      console.log('PROBE $ exists:', await $(sel).isExisting());
    } catch (e) {
      console.log('PROBE $ error:', e.name, e.message.split('\n')[0]);
    }
    try {
      await TeamPage.open();
      console.log('PROBE TeamPage.open OK');
    } catch (e) {
      console.log('PROBE open error:', e.name, e.message.split('\n')[0]);
    }
  });
});
