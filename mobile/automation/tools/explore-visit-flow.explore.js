// EXPLORER (not a test): walks a full AI visit as far as it can and saves
// every screen (screenshot + labels + clickable elements with positions), so
// the Visit / Sample page objects are written from the real UI.
//
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-visit-flow.explore.js
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';
import { resetApp } from '../test/support/app.js';
import { closeKeyboard } from '../test/support/ui.js';

const OUT = './explore-output/visit-flow';
let n = 0;

async function snap(name) {
  fs.mkdirSync(OUT, { recursive: true });
  const tag = `${String(++n).padStart(2, '0')}-${name}`;
  fs.writeFileSync(`${OUT}/${tag}.xml`, await driver.getPageSource());
  await driver.saveScreenshot(`${OUT}/${tag}.png`);
  const rows = [];
  for (const e of await $$('//*[@content-desc or @hint or @clickable="true"]')) {
    try {
      const d = (await e.getAttribute('content-desc')) || '';
      const h = (await e.getAttribute('hint')) || '';
      const c = (await e.getAttribute('clickable')) === 'true';
      const cls = ((await e.getAttribute('class')) || '').split('.').pop();
      const { x, y } = await e.getLocation();
      if (d || h || c) rows.push(`${c ? '*' : ' '}${cls} y=${y} x=${x} ${JSON.stringify(d.replace(/\n/g, ' | '))}${h ? ` hint=${JSON.stringify(h)}` : ''}`);
    } catch {
      /* element vanished */
    }
  }
  console.log(`\n== ${tag}\n${rows.join('\n')}`);
}

async function tap(desc, { startsWith = false, timeout = 10000 } = {}) {
  const sel = startsWith
    ? `android=new UiSelector().descriptionStartsWith("${desc}").clickable(true)`
    : `//*[@content-desc="${desc}"]`;
  let el;
  await browser.waitUntil(async () => (el = (await $$(sel))[0]) !== undefined, {
    timeout,
    timeoutMsg: `"${desc}" not found`,
  }); // first match if several
  await el.click();
  await browser.pause(1500);
}

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    console.log(`STEP "${name}" FAILED: ${e.message.split('\n')[0]}`);
    await snap(`FAIL-${name}`);
    throw e;
  }
}

describe('explore full AI visit', () => {
  it('walks the visit flow', async () => {
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
    await resetApp();
    await loginAs({ email: 'e2e-collector2@example.com', otp: '123456', projectCode: 'E2E-001' });

    await step('open add visit', async () => {
      await browser.pause(2000); // let Home finish loading
      for (let i = 0; i < 3; i++) {
        await HomePage.addVisitButton.click();
        if (await $('~Select Site').waitForExist({ timeout: 6000 }).then(() => true, () => false)) break;
      }
      await browser.pause(6000); // nearby-sites list loads
      const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
      await search.click();
      await search.addValue('Auto One');
      await closeKeyboard();
      await browser.pause(2500);
      await tap('Auto One', { startsWith: true });
      await tap('Select Existing Site');
      await browser.pause(2500);
    });
    await snap('visit-details');

    await step('tick AI', async () => {
      await tap('AI - Avian Influenza');
      await browser.pause(1500);
    });
    await snap('ai-ticked');
    // scroll down to see all AI questions
    const { height } = await driver.getWindowSize();
    for (let k = 0; k < 3; k++) {
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.25), width: 30, height: Math.round(height * 0.5), direction: 'down', percent: 0.7 });
      await browser.pause(700);
      await snap(`ai-questions-${k}`);
    }

    await step('proceed from visit details', async () => {
      await tap('Proceed');
      await browser.pause(2500);
    });
    await snap('after-visit-details');

    await step('guidelines', async () => {
      if (await $('//*[@content-desc="Proceed"]').isExisting()) await tap('Proceed');
    });
    await snap('collection-type');

    await step('choose both, start clinical', async () => {
      await tap('Both');
      await snap('both-chosen');
      const clinical = await $$('//*[@content-desc="Clinical samples"]');
      await clinical[clinical.length - 1].click(); // the "start with" choice
      await browser.pause(800);
      await tap('Proceed');
      await browser.pause(3000);
    });
    await snap('animal-metadata');

    await step('continue to sample selection', async () => {
      await tap('Continue to Sample Selection');
      await browser.pause(3000);
    });
    await snap('sample-selection');

    // "+" of a sample row: the clickable element right of the row label.
    async function plus(label) {
      const lab = await $(`//*[@content-desc="${label}"]`);
      const { y } = await lab.getLocation();
      const cands = await $$('//*[@clickable="true"]');
      let best;
      let bestX = -1;
      for (const c of cands) {
        const p = await c.getLocation().catch(() => null);
        if (p && Math.abs(p.y - y) < 60 && p.x > bestX) {
          best = c;
          bestX = p.x;
        }
      }
      await best.click();
      await browser.pause(700);
    }
    const id = Date.now().toString(36).toUpperCase();

    await step('select 1 Blood and generate barcode', async () => {
      await plus('Blood');
      await snap('blood-plus');
      await tap('Proceed');
      await browser.pause(2500);
      await snap('clinical-barcodes');
      const prefix = (await $$('//android.widget.EditText'))[0];
      await prefix.click();
      await prefix.addValue(`BCX${id}`);
      await closeKeyboard();
      await tap('Generate');
      await snap('barcode-generated');
      await tap('Save & Continue');
      await browser.pause(3000);
    });
    await snap('clinical-saved');

    await step('environmental', async () => {
      await tap('Continue to Environmental');
      await browser.pause(2500);
      await snap('env-types');
      const firstType = (await $$('//*[@content-desc="Environmental"]'))[0];
      const { y } = await firstType.getLocation();
      const label = await $$('//*[@content-desc]');
      let typeName;
      for (const l of label) {
        const p = await l.getLocation().catch(() => null);
        const d = await l.getAttribute('content-desc').catch(() => '');
        if (p && p.y < y && y - p.y < 80 && d && d !== 'Environmental' && !/^\p{Extended_Pictographic}/u.test(d)) typeName = d;
      }
      console.log('ENV TYPE', typeName);
      await plus(typeName);
      await tap('Proceed');
      await browser.pause(2500);
      const prefix = (await $$('//android.widget.EditText'))[0];
      await prefix.click();
      await prefix.addValue(`BEX${id}`);
      await closeKeyboard();
      await tap('Generate');
      await tap('Save & Continue');
      await browser.pause(3000);
    });
    await snap('env-saved');

    await step('review', async () => {
      await tap('Review Visit');
      await browser.pause(3000);
    });
    await snap('review');
    const { height: h2 } = await driver.getWindowSize();
    for (let k = 0; k < 3; k++) {
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(h2 * 0.25), width: 30, height: Math.round(h2 * 0.5), direction: 'down', percent: 0.7 });
      await browser.pause(700);
      await snap(`review-${k}`);
    }

    await step('submit', async () => {
      await tap('Submit Visit');
      await browser.pause(6000);
    });
    await snap('after-submit');
    console.log('IDS', id);
  });
});
