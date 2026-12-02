// EXPLORER (not a test): the screens not mapped yet - Select Site distance
// filter, View Pending Visits, Visits tab filters + cards, Overdue Revisit /
// Mark as Skipped.
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';
import VisitFlow from '../test/pageobjects/visit-flow.page.js';
import { resetApp, APP_ID } from '../test/support/app.js';
import { byDesc } from '../test/support/ui.js';

const OUT = './explore-output/visit-entry';
let n = 0;
async function snap(name) {
  fs.mkdirSync(OUT, { recursive: true });
  const tag = `${String(++n).padStart(2, '0')}-${name}`;
  await driver.saveScreenshot(`${OUT}/${tag}.png`);
  const rows = [];
  for (const e of await $$('//*[@content-desc or @hint or @clickable="true"]')) {
    try {
      const d = (await e.getAttribute('content-desc')) || '';
      const h = (await e.getAttribute('hint')) || '';
      const c = (await e.getAttribute('clickable')) === 'true';
      const cls = ((await e.getAttribute('class')) || '').split('.').pop();
      const { x, y } = await e.getLocation();
      if ((d && d !== 'null') || (h && h !== 'null') || c) rows.push(`${c ? '*' : ' '}${cls} y=${y} x=${x} ${JSON.stringify(d.replace(/\n/g, ' | '))}${h && h !== 'null' ? ` hint=${JSON.stringify(h)}` : ''}`);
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
async function scrollDown(times = 1) {
  const { height } = await driver.getWindowSize();
  for (let k = 0; k < times; k++) {
    await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.5), direction: 'down', percent: 0.8 });
    await browser.pause(500);
  }
}
// Back to Home with the APP's back arrow (Android's Back closes the app on
// some screens). If the app got closed anyway, open it again.
async function home() {
  for (let i = 0; i < 6; i++) {
    if ((await driver.queryAppState(APP_ID)) !== 4) {
      await driver.activateApp(APP_ID);
      await browser.pause(4000);
    }
    if (await HomePage.addVisitButton.isDisplayed().catch(() => false)) return;
    if (await HomePage.homeTab.isDisplayed().catch(() => false)) {
      await HomePage.homeTab.click();
    } else {
      const back = (await $$('~Back'))[0] ?? (await $$('//android.widget.Button'))[0];
      if (back) await back.click().catch(() => {});
    }
    await browser.pause(1200);
  }
}

describe('explore visit entry points', () => {
  it('maps the screens', async () => {
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
    await resetApp();
    await loginAs({ email: 'e2e-collector2@example.com', otp: '123456', projectCode: 'E2E-001' });

    const ONLY_OVERDUE = process.env.ONLY_OVERDUE === '1';
    if (ONLY_OVERDUE) {
      const expandOverdue = async () => {
        await HomePage.visitsTab.click();
        await browser.pause(3000);
        await $('android=new UiSelector().descriptionStartsWith("Overdue Visits")').click();
        await browser.pause(1500);
      };
      await safe('overdue revisit', async () => {
        await expandOverdue();
        await snap('overdue-expanded');
        await (await $$('~Revisit'))[0].click();
        await browser.pause(3000);
        await snap('after-revisit');
      });
      await home();
      await safe('mark as skipped', async () => {
        await expandOverdue();
        const skip = (await $$('~Mark as Skipped'))[0];
        console.log('SKIP clickable/enabled', await skip.getAttribute('clickable'), await skip.getAttribute('enabled'));
        await skip.click();
        await browser.pause(2000);
        await snap('after-mark-skipped');
        await byDesc('Overdue Visits', { }).isExisting().catch(() => {});
      });
      await home();
      await safe('start visit from upcoming', async () => {
        await HomePage.visitsTab.click();
        await browser.pause(3000);
        const card = (await $$('android=new UiSelector().descriptionContains("Round").clickable(true)'))[0];
        await card.click();
        await browser.pause(3000);
        await byDesc('Start Visit').click();
        await browser.pause(3000);
        await snap('after-start-visit');
      });
      return;
    }

    await safe('distance filter', async () => {
      await VisitFlow.openAddVisit();
      await browser.pause(6000);
      await byDesc('50.0km').click();
      await browser.pause(1000);
      await byDesc('2.0km').click();
      await browser.pause(3000);
      await snap('at-2km');
      await byDesc('2.0km').click();
      await browser.pause(1000);
      await byDesc('10.0km').click();
      await browser.pause(3000);
      await snap('at-10km');
      for (let k = 0; k < 8 && !(await byDesc('View Pending Visits').isExisting()); k++) await scrollDown();
      await byDesc('View Pending Visits').click();
      await browser.pause(3000);
      await snap('view-pending-visits');
    });
    await home();

    await safe('visits tab filters', async () => {
      await HomePage.visitsTab.click();
      await browser.pause(3000);
      await snap('visits-pending');
      await byDesc('All Sites').click();
      await browser.pause(1200);
      await snap('all-sites-filter');
      await (await $$('~Dismiss'))[0]?.click().catch(() => {});
      await browser.pause(800);
      await byDesc('All dates').click();
      await browser.pause(1200);
      await snap('all-dates-filter');
      await (await $$('~Dismiss'))[0]?.click().catch(() => {});
      await browser.pause(800);
    });
    await home();

    await safe('upcoming card', async () => {
      await HomePage.visitsTab.click();
      await browser.pause(3000);
      await scrollDown(1);
      const card = (await $$('android=new UiSelector().descriptionContains("Round").clickable(true)'))[0];
      console.log('CARD', await card.getAttribute('content-desc'));
      await card.click();
      await browser.pause(3000);
      await snap('after-upcoming-card');
    });
    await home();

    await safe('overdue revisit', async () => {
      await HomePage.visitsTab.click();
      await browser.pause(3000);
      await (await $$('~Revisit'))[0].click();
      await browser.pause(3000);
      await snap('after-revisit');
    });
    await home();

    await safe('mark as skipped', async () => {
      await HomePage.visitsTab.click();
      await browser.pause(3000);
      const skip = (await $$('~Mark as Skipped'))[0];
      console.log('SKIP clickable/enabled', await skip.getAttribute('clickable'), await skip.getAttribute('enabled'));
      await skip.click();
      await browser.pause(2000);
      await snap('after-mark-skipped');
    });
  });
});
