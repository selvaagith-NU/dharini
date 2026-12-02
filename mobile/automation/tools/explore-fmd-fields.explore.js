// EXPLORER (not a test): the FMD-specific controls (Species & Herd, Gender,
// Disease History sheet, toggles, vectors) and the per-sample Quantity / Unit /
// Add Replicate controls.
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import VisitFlow, { tapByLabel as tap } from '../test/pageobjects/visit-flow.page.js';
import { resetApp } from '../test/support/app.js';
import { byDesc, scrollIntoView, controlBelow, closeKeyboard } from '../test/support/ui.js';

const OUT = './explore-output/fmd-fields';
let n = 0;
async function snap(name) {
  fs.mkdirSync(OUT, { recursive: true });
  const tag = `${String(++n).padStart(2, '0')}-${name}`;
  await driver.saveScreenshot(`${OUT}/${tag}.png`);
  const rows = [];
  for (const e of await $$('//*[@content-desc or @hint or @clickable="true" or @checkable="true"]')) {
    try {
      const d = (await e.getAttribute('content-desc')) || '';
      const c = (await e.getAttribute('clickable')) === 'true';
      const chk = await e.getAttribute('checked');
      const cls = ((await e.getAttribute('class')) || '').split('.').pop();
      const { x, y } = await e.getLocation();
      if ((d && d !== 'null') || c) rows.push(`${c ? '*' : ' '}${cls} y=${y} x=${x} chk=${chk} ${JSON.stringify(d.replace(/\n/g, ' | '))}`);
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
async function down(times = 1) {
  const { height } = await driver.getWindowSize();
  for (let k = 0; k < times; k++) {
    await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.5), direction: 'down', percent: 0.8 });
    await browser.pause(500);
  }
}

describe('explore FMD fields', () => {
  it('maps the FMD controls', async () => {
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
    await resetApp();
    await loginAs({ email: 'e2e-collector2@example.com', otp: '123456', projectCode: 'E2E-001' });
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite('Auto FMD');

    await safe('fmd visit details', async () => {
      await VisitFlow.tickDisease('FMD - Foot & Mouth Disease');
      await snap('fmd-ticked');
      await down(1);
      await snap('fmd-details-1');
      await scrollIntoView(() => byDesc('Species'), { label: 'Species' });
      await (await controlBelow('Species')).click();
      await browser.pause(1200);
      await snap('species-sheet');
      await driver.back();
      await browser.pause(800);
      await down(2);
      await snap('fmd-details-2');
    });

    await safe('to animal form', async () => {
      await VisitFlow.proceed();
      await VisitFlow.passGuidelines();
      await VisitFlow.chooseCollection('Clinical samples');
      await snap('fmd-animal-form');
    });

    await safe('gender + disease history', async () => {
      await scrollIntoView(() => byDesc('Gender'), { label: 'Gender' });
      await (await controlBelow('Gender')).click();
      await browser.pause(1200);
      await snap('gender-sheet');
      await tap('Female');
      await scrollIntoView(() => byDesc('Disease History'), { label: 'Disease History' });
      await (await controlBelow('Disease History')).click();
      await browser.pause(1200);
      await snap('disease-history-sheet');
      await tap('No history');
      await tap('FMD-within 1 year');
      await snap('disease-history-two-ticked');
      await tap('Done');
      await snap('after-done');
      await down(2);
      await snap('fmd-animal-bottom');
    });

    await safe('sample controls', async () => {
      await VisitFlow.continueToSamples();
      await snap('fmd-sample-types');
      await VisitFlow.addSamples('Blood', 1);
      await VisitFlow.proceed();
      await VisitFlow.generateBarcodes([`FX${Date.now().toString(36).toUpperCase()}`]);
      await snap('generated');
      await (await controlBelow('Quantity').catch(() => null));
      const unit = await $('~Unit');
      await unit.click();
      await browser.pause(1200);
      await snap('unit-sheet');
      await driver.back();
      await browser.pause(800);
      await tap('Add Replicate');
      await snap('after-add-replicate');
      await closeKeyboard();
    });
  });
});
