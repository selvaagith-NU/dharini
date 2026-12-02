// EXPLORER (not a test): what does the collector-admin's Team screen do?
// (Team never finishes loading for the admin while it works for a collector.)
// Records the screen every 15 s for 90 s.
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-team-admin.explore.js
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';
import { resetApp } from '../test/support/app.js';

const OUT = './explore-output/team-admin';

describe('EXPLORE team admin', () => {
  it('records the admin Team screen while it loads', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    await resetApp();
    await loginAs({ email: 'e2e-cadmin@example.com', otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
    await HomePage.addVisitButton.waitForDisplayed({ timeout: 30000 });
    console.log('LOGGED IN', new Date().toISOString());
    await HomePage.teamTab.click();
    for (let i = 0; i <= 6; i++) {
      await browser.pause(i === 0 ? 2000 : 15000);
      const tag = `t${String(i * 15).padStart(3, '0')}s`;
      await driver.saveScreenshot(`${OUT}/${tag}.png`);
      const src = await driver.getPageSource();
      fs.writeFileSync(`${OUT}/${tag}.xml`, src);
      const labels = [...src.matchAll(/content-desc="([^"]+)"/g)].map((m) => m[1].replace(/&#10;/g, ' | ')).filter((d) => d !== 'null');
      console.log(`== ${tag} ${new Date().toISOString()} :: ${labels.slice(0, 12).join(' || ')}`);
    }
  });
});
