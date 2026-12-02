// EXPLORER (not a test): what the user SEES after a wrong code, and what
// happens when Logout is tapped. Logs every label on screen every 500 ms.
import fs from 'node:fs';
import LoginPage from '../test/pageobjects/login.page.js';
import OtpPage from '../test/pageobjects/otp.page.js';
import HomePage from '../test/pageobjects/home.page.js';
import { loginAs } from '../test/flows/login.flow.js';
import { resetApp } from '../test/support/app.js';

const OUT = './explore-output/login';
async function labels(tag) {
  const seen = new Set();
  for (const e of await $$('//*[@content-desc]')) {
    const d = await e.getAttribute('content-desc').catch(() => '');
    if (d) seen.add(d.replace(/\n/g, ' | '));
  }
  console.log(`[${tag}]`, JSON.stringify([...seen]));
}
async function snap(n) {
  fs.mkdirSync(OUT, { recursive: true });
  await driver.saveScreenshot(`${OUT}/${n}.png`);
}

describe('explore login messages', () => {
  it('wrong code', async () => {
    await resetApp();
    await LoginPage.requestOtpWithEmail('e2e-collector2@example.com');
    await OtpPage.heading.waitForDisplayed({ timeout: 15000 });
    await OtpPage.enterCode('111111');
    for (let i = 0; i < 8; i++) {
      await labels(`wrong-code t=${i * 0.5}s`);
      if (i === 1) await snap('wrong-code');
      await browser.pause(500);
    }
  });

  it('logout', async () => {
    await resetApp();
    await loginAs({ email: 'e2e-collector2@example.com', otp: '123456', projectCode: 'E2E-001' });
    await HomePage.profileTab.click();
    await browser.pause(1500);
    const btn = await $('~Logout');
    console.log('[logout] exists', await btn.isExisting(), 'displayed', await btn.isDisplayed(), 'clickable', await btn.getAttribute('clickable'));
    const loc = await btn.getLocation();
    const size = await btn.getSize();
    console.log('[logout] rect', JSON.stringify({ ...loc, ...size }));
    await btn.click();
    for (let i = 0; i < 6; i++) {
      await browser.pause(1000);
      await labels(`after-logout t=${i + 1}s`);
    }
    await snap('after-logout');
  });
});
