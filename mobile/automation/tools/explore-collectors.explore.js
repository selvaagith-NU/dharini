// EXPLORER (not a test): what the collectors list and the chips look like.
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';
import { byDesc, scrollIntoView, controlBelow } from '../test/support/ui.js';

const OUT = './explore-output/collectors';
async function snap(n) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${n}.xml`, await driver.getPageSource());
  await driver.saveScreenshot(`${OUT}/${n}.png`);
  console.log('saved', n);
}

describe('collectors', () => {
  it('opens the list and adds one', async () => {
    await loginAs({ email: 'e2e-cadmin@example.com', otp: '123456', projectCode: 'E2E-001' });
    await HomePage.sitesTab.click();
    await $('//*[@content-desc="Create Site" and @clickable="true"]').click();
    await scrollIntoView(() => byDesc('Select Collectors'), { label: 'collectors' });
    await (await controlBelow('Select Collectors')).click();
    await browser.pause(1200);
    await snap('1-list-open');
    const opts = await $$('//android.widget.Button[@content-desc]');
    for (const o of opts) console.log('OPTION:', JSON.stringify(await o.getAttribute('content-desc')));
    await opts[opts.length - 1].click();
    await browser.pause(1000);
    await snap('2-after-first-pick');
    const all = await $$('//*[@content-desc]');
    for (const e of all) console.log('LABEL:', JSON.stringify(await e.getAttribute('content-desc')));
  });
});
