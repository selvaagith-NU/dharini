// EXPLORER (not a test). Walks the Sites screens as the collector-admin and
// saves each screen's element tree + screenshot to ./explore-output/, so the
// page objects can be written from the real UI instead of guesses.
//
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-sites.explore.js
//
// It never submits the Create Site form.
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';

const OUT = './explore-output';

async function snap(name) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}.xml`, await driver.getPageSource());
  await driver.saveScreenshot(`${OUT}/${name}.png`);
  console.log(`saved ${name}`);
}

// Scroll a long form down one screen at a time, saving each part.
async function snapWhileScrolling(prefix, maxScreens = 12) {
  let last = '';
  for (let i = 0; i < maxScreens; i++) {
    const src = await driver.getPageSource();
    if (src === last) break;
    last = src;
    await snap(`${prefix}-${String(i).padStart(2, '0')}`);
    const { width, height } = await driver.getWindowSize();
    await driver.execute('mobile: scrollGesture', {
      left: 0, top: Math.round(height * 0.2), width, height: Math.round(height * 0.6),
      direction: 'down', percent: 0.75,
    });
    await browser.pause(700);
  }
}

describe('Explore Sites screens (collector-admin)', () => {
  it('saves every Sites screen', async () => {
    await loginAs({ email: 'e2e-cadmin@example.com', otp: process.env.TEST_OTP || '123456', projectCode: 'E2E-001' });
    await snap('01-home');

    await HomePage.sitesTab.click();
    await browser.pause(2000);
    await snap('02-sites-list');

    await $('~Create Site').click();
    await browser.pause(2500);
    await snapWhileScrolling('03-create-site');

    await HomePage.teamTab.click().catch(() => {});
    await browser.pause(2000);
    await snap('04-team');
  });
});
