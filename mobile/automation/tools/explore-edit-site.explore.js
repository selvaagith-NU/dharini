// EXPLORER (not a test): maps Site Details, Edit Site and Update Collection
// Plan in the REAL staging APK (the local Flutter source is older than the
// APK, so screens are recorded instead of guessed). Run:
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-edit-site.explore.js
// Output: explore-output/edit-site/NN-*.png + the element list in the log.
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';
import SitesPage from '../test/pageobjects/sites.page.js';
import { resetApp } from '../test/support/app.js';
import { byDesc, scrollIntoView } from '../test/support/ui.js';
import { createSite, uniqueName } from '../test/support/fixtures.js';

const OUT = './explore-output/edit-site';
let n = 0;
async function snap(name) {
  fs.mkdirSync(OUT, { recursive: true });
  const tag = `${String(++n).padStart(2, '0')}-${name}`;
  await driver.saveScreenshot(`${OUT}/${tag}.png`);
  fs.writeFileSync(`${OUT}/${tag}.xml`, await driver.getPageSource());
  const rows = [];
  for (const e of await $$('//*[@content-desc or @hint or @clickable="true"]')) {
    try {
      const d = (await e.getAttribute('content-desc')) || '';
      const h = (await e.getAttribute('hint')) || '';
      const c = (await e.getAttribute('clickable')) === 'true';
      const en = (await e.getAttribute('enabled')) === 'true';
      const cls = ((await e.getAttribute('class')) || '').split('.').pop();
      const { x, y } = await e.getLocation();
      if ((d && d !== 'null') || (h && h !== 'null') || c) rows.push(`${c ? '*' : ' '}${en ? '' : '(disabled) '}${cls} y=${y} x=${x} ${JSON.stringify(d.replace(/\n/g, ' | '))}${h && h !== 'null' ? ` hint=${JSON.stringify(h)}` : ''}`);
    } catch {
      /* gone */
    }
  }
  console.log(`\n== ${tag}\n${rows.join('\n')}`);
}
async function safe(name, fn) {
  try {
    await fn();
  } catch (e) {
    console.log(`STEP "${name}" FAILED: ${e.message.split('\n')[0]}`);
    await snap(`FAIL-${name}`);
  }
}
// Snapshot every screenful of a long form, top to bottom.
async function snapAll(name, pages = 8) {
  const { height } = await driver.getWindowSize();
  for (let k = 0; k < 6; k++) await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.5), direction: 'up', percent: 1 });
  for (let p = 0; p < pages; p++) {
    await snap(`${name}-${p}`);
    const before = await driver.getPageSource();
    await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.5), direction: 'down', percent: 0.75 });
    await browser.pause(600);
    if ((await driver.getPageSource()) === before) break;
  }
}
// The pencil icon in the top bar (unlabeled clickable, top right).
async function headerPencil() {
  const { width, height } = await driver.getWindowSize();
  for (const c of await $$('//*[@clickable="true"]')) {
    const p = await c.getLocation().catch(() => null);
    const d = await c.getAttribute('content-desc').catch(() => '');
    if (p && p.y < height * 0.1 && p.x > width * 0.75 && (!d || d === 'null')) return c;
  }
  return null;
}

describe('EXPLORE edit site', () => {
  it('maps Site Details, Edit Site and Update Collection Plan', async () => {
    // a site with THREE collectors, weekly plan
    const site = await createSite({
      name: uniqueName('Explore edit'),
      disease: 'FMD',
      collectors: ['e2e-collector@example.com', 'e2e-collector2@example.com', 'e2e-collector3@example.com'],
      interval: 7,
      days: ['Monday'],
      durationMonths: 2,
    });
    console.log('SITE', site.name);
    await resetApp();
    await loginAs({ email: 'e2e-cadmin@example.com', otp: process.env.TEST_OTP, projectCode: 'E2E-001' });

    await safe('open site', async () => {
      await HomePage.sitesTab.click();
      await browser.pause(3000);
      await SitesPage.openSite(site.name);
      await byDesc('Site Details').waitForExist({ timeout: 15000 });
    });
    await snapAll('site-details', 6);

    await safe('edit site', async () => {
      const { height } = await driver.getWindowSize();
      for (let k = 0; k < 6; k++) await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.5), direction: 'up', percent: 1 });
      const pencil = await headerPencil();
      if (!pencil) throw new Error('no header pencil');
      await pencil.click();
      await browser.pause(3000);
    });
    await snapAll('edit-site', 10);

    await safe('back from edit site', async () => {
      await (await $$('~Back'))[0].click();
      await browser.pause(2500);
    });
    await snap('after-back');

    await safe('open collection plan edit', async () => {
      if (!(await byDesc('Site Details').isExisting())) {
        await HomePage.sitesTab.click();
        await browser.pause(2000);
        await SitesPage.openSite(site.name);
      }
      const cfg = await scrollIntoView(() => byDesc('Collection Configuration'), { label: '"Collection Configuration"' });
      const { y } = await cfg.getLocation();
      let pencil;
      let maxX = -1;
      for (const c of await $$('//*[@clickable="true"]')) {
        const p = await c.getLocation().catch(() => null);
        if (p && Math.abs(p.y - y) < 80 && p.x > maxX) {
          pencil = c;
          maxX = p.x;
        }
      }
      await pencil.click();
      await browser.pause(3000);
    });
    await snapAll('edit-plan', 10);
  });
});
