// EXPLORER (not a test): what does Collection Details show for a site -
// especially the "Disease" section and the farm type line? Scrolls to the
// bottom and records every screenful.
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-collection-details.explore.js
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import { resetApp } from '../test/support/app.js';
import { createSite, uniqueName } from '../test/support/fixtures.js';
import { openUpcomingCard } from '../test/flows/visits-tab.flow.js';

const OUT = './explore-output/collection-details';

describe('EXPLORE collection details', () => {
  it('records Collection Details top to bottom (AI broiler + FMD sites)', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const ai = await createSite({ name: uniqueName('CD AI'), disease: 'AI' });
    const fmd = await createSite({ name: uniqueName('CD FMD'), disease: 'FMD' });
    await resetApp();
    await loginAs({ email: 'e2e-collector2@example.com', otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
    for (const site of [ai, fmd]) {
      await openUpcomingCard(site.name);
      // dismiss a resume dialog if one shows
      if (await $('~Start Fresh').isExisting().catch(() => false)) await $('~Start Fresh').click();
      const { height } = await driver.getWindowSize();
      for (let p = 0; p < 6; p++) {
        const tag = `${site.name.includes('AI') ? 'ai' : 'fmd'}-${p}`;
        await driver.saveScreenshot(`${OUT}/${tag}.png`);
        const src = await driver.getPageSource();
        const labels = [...src.matchAll(/content-desc="([^"]+)"/g)].map((m) => m[1].replace(/&#10;/g, ' | ')).filter((d) => d !== 'null');
        console.log(`== ${tag} :: ${labels.join(' || ')}`);
        const before = src;
        await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.45), direction: 'down', percent: 0.8 });
        await browser.pause(700);
        if ((await driver.getPageSource()) === before) break;
      }
      await (await $$('~Back'))[0]?.click().catch(() => driver.back());
      await browser.pause(1500);
    }
  });
});
