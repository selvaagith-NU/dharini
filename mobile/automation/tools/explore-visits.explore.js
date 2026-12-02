// EXPLORER (not a test): the Visits tab and the start of "Add Visit", as a
// collector who is assigned to sites. Saves each screen + its labels.
//
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-visits.explore.js
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';
import { resetApp } from '../test/support/app.js';

const OUT = './explore-output/visits';
async function snap(name) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}.xml`, await driver.getPageSource());
  await driver.saveScreenshot(`${OUT}/${name}.png`);
  const labels = new Set();
  for (const e of await $$('//*[@content-desc or @hint]')) {
    const d = (await e.getAttribute('content-desc').catch(() => '')) || '';
    const h = (await e.getAttribute('hint').catch(() => '')) || '';
    const c = (await e.getAttribute('clickable').catch(() => '')) === 'true' ? '*' : '';
    if (d || h) labels.add(`${c}${d.replace(/\n/g, ' | ')}${h ? ` [hint:${h}]` : ''}`);
  }
  console.log(`== ${name}: ${JSON.stringify([...labels])}`);
}

describe('explore visits', () => {
  it('walks Visits tab and Add Visit', async () => {
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
    await resetApp();
    await loginAs({ email: 'e2e-collector2@example.com', otp: '123456', projectCode: 'E2E-001' });
    await browser.pause(2000);
    await snap('01-home');

    await HomePage.visitsTab.click();
    await browser.pause(2500);
    await snap('02-visits-tab');

    await HomePage.homeTab.click();
    await browser.pause(1500);
    await HomePage.addVisitButton.click();
    await browser.pause(8000); // let the nearby-sites list load
    await snap('03-add-visit');

    // Search a site assigned to CollectorTwo and pick it.
    const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
    await search.click();
    await search.addValue('Auto FMD');
    if (await driver.isKeyboardShown()) await driver.back();
    await browser.pause(3000);
    await snap('04-search-results');

    const first = await $('android=new UiSelector().descriptionStartsWith("Auto FMD MWW245Y8").clickable(true)');
    if (await first.isExisting()) {
      await first.click();
      await browser.pause(1500);
      await snap('05-site-picked');
      await $('~Select Existing Site').click();
      await browser.pause(4000);
      await snap('06-after-select-existing');

      // Add Visit Details: choose FMD, then Proceed.
      await $('~FMD - Foot & Mouth Disease').click();
      await browser.pause(800);
      await $('~Proceed').click();
      await browser.pause(4000);
      await snap('07-after-proceed');
      // Whatever comes next: snapshot it, and if there is a single obvious
      // "continue" button, tap it and snapshot again (up to 3 screens).
      for (let i = 8; i <= 9; i++) {
        const next = await $('android=new UiSelector().descriptionMatches("(?i)^(proceed|continue|next|start.*|begin.*|i understand|got it)$").clickable(true)');
        if (!(await next.isExisting())) break;
        console.log(`tapping "${await next.getAttribute('content-desc')}"`);
        await next.click();
        await browser.pause(4000);
        await snap(`${String(i).padStart(2, '0')}-next`);
      }

      // Sample Collection type: choose Clinical, then Proceed.
      if (await $('~Clinical samples').isExisting()) {
        await $('~Clinical samples').click();
        await browser.pause(800);
        await $('~Proceed').click();
        await browser.pause(4000);
        await snap('20-clinical-1');
        const { width, height } = await driver.getWindowSize();
        for (let k = 2; k <= 5; k++) {
          await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.25), width: 30, height: Math.round(height * 0.5), direction: 'down', percent: 0.7 });
          await browser.pause(800);
          await snap(`20-clinical-${k}`);
        }
      }
    } else {
      console.log('no clickable "Auto FMD" site found in the list');
    }
  });
});
