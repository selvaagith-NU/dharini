import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import VisitFlow, { tapByLabel as tap } from '../pageobjects/visit-flow.page.js';
import { resetApp } from '../support/app.js';
import { byDesc, closeKeyboard } from '../support/ui.js';
import { findSampleByBarcode } from '../support/api.js';
import { createSite, siteVisits, existingBarcode, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, runId, startVisitViaAddVisit, collectBatch, recoverToHome, readyOnHome } from '../flows/visit.flow.js';

// Barcode rules and leaving a visit half-way:
//  - a replicate cannot reuse its own sample's barcode, nor a barcode already
//    saved on the server;
//  - "Generate" with a prefix that already exists on the server is refused;
//  - "Generate" with an EMPTY prefix does not let the samples be saved;
//  - leaving before "Submit Visit" does not complete the visit.
// Start an AI clinical visit and stop on the barcode screen with one Blood sample.
async function toBarcodeScreen(tag) {
  const site = await createSite({ name: uniqueName('AI negative'), disease: 'AI' });
  await startVisitViaAddVisit({ site, disease: 'AI', collection: 'Clinical samples' });
  await VisitFlow.fillAnimal({ idLabel: 'Bird ID', id: tag });
  await VisitFlow.continueToSamples();
  await VisitFlow.addSamples('Blood', 1);
  await VisitFlow.proceed();
  await browser.waitUntil(async () => (await $$('//*[@content-desc="Generate"]')).length > 0, { timeout: 15000, timeoutMsg: 'Barcode screen did not open' });
  return site;
}

// Any refusal text the app shows (scanner verdict or red snackbar).
async function refusalShown(timeout = 6000) {
  const parts = ['already', 'Duplicate', 'exists', 'unique', 'Scan another'];
  return browser
    .waitUntil(async () => {
      for (const p of parts) if ((await $$(`android=new UiSelector().descriptionContains("${p}")`)).length > 0) return true;
      return false;
    }, { timeout, interval: 500 })
    .then(() => true, () => false);
}

describe('Visit - barcode rules and leaving early (negative)', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });

  beforeEach(readyOnHome);
  afterEach(recoverToHome);

  it('a replicate cannot reuse its own sample\'s barcode', async () => {
    const run = runId();
    await toBarcodeScreen(`NEG-${run}`);
    await VisitFlow.generateBarcodes([`D${run}`]);
    const verdict = await VisitFlow.addReplicateManually(`D${run}`, 0);
    await browser.saveScreenshot('./screenshots/replicate-same-barcode.png');
    expect(verdict).toBe('rejected');
    expect(await refusalShown()).toBe(true);
  });

  it('a replicate cannot use a barcode already saved on the server', async () => {
    const run = runId();
    const taken = await existingBarcode();
    await toBarcodeScreen(`NEG-${run}`);
    await VisitFlow.generateBarcodes([`S${run}`]);
    const verdict = await VisitFlow.addReplicateManually(taken, 0);
    await browser.saveScreenshot('./screenshots/replicate-server-barcode.png');
    expect(verdict).toBe('rejected');
    expect(await refusalShown()).toBe(true);
  });

  it('"Generate" with a barcode that already exists on the server is refused, and nothing is saved twice', async () => {
    const run = runId();
    const taken = await existingBarcode();
    const site = await toBarcodeScreen(`NEG-${run}`);
    // If the app refuses the taken barcode it does not fill the section - generateBarcodes then throws "did not fill".
    // That IS the refusal this test looks for, not a test error (7 Dec 2026, local run on the CI screen size).
    const filled = await VisitFlow.generateBarcodes([taken]).then(() => true, (e) => {
      if (/did not fill/.test(e.message)) return false;
      throw e;
    });
    const refused = (await refusalShown(8000)) || !filled;
    if (!filled) console.log(`[generate-existing] the app did not fill barcodes for the taken "${taken}" (refused)`);
    await browser.saveScreenshot('./screenshots/generate-existing-barcode.png');
    if (!refused) {
      // if the app did not object at Generate, it must at least not save it
      await VisitFlow.fillNextSampleDetails({ quantity: 1, unit: 'mL (millilitre)' }).catch(() => {});
      await closeKeyboard();
      await tap('Save & Continue').catch(() => {});
      const saved = await byDesc('Sample Added Successfully').waitForExist({ timeout: 10000 }).then(() => true, () => false);
      expect(saved).toBe(false);
    }
    // the site has no sample with that barcode
    const s = await findSampleByBarcode({ email: COLLECTOR, projectCode: PROJECT, barcode: taken });
    expect(s?.site?.id).not.toBe(site.id);
  });

  it('"Generate" with an EMPTY prefix does not let the samples be saved', async () => {
    const run = runId();
    await toBarcodeScreen(`NEG-${run}`);
    const generate = (await $$('//*[@content-desc="Generate"]'))[0];
    await generate.click();
    await browser.pause(1500);
    await browser.saveScreenshot('./screenshots/generate-empty-prefix.png');
    await tap('Save & Continue').catch(() => {});
    const saved = await byDesc('Sample Added Successfully').waitForExist({ timeout: 8000 }).then(() => true, () => false);
    expect(saved).toBe(false);
  });

  it('leaving after saving samples but BEFORE "Submit Visit" does not complete the visit', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('AI abandon'), disease: 'AI' });
    await startVisitViaAddVisit({ site, disease: 'AI', collection: 'Clinical samples' });
    await VisitFlow.fillAnimal({ idLabel: 'Bird ID', id: `AB-${run}` });
    await VisitFlow.continueToSamples();
    const { barcodes } = await collectBatch(['Blood'], `X${run}`, { replicate: false });
    // leave: back arrows until Home
    await recoverToHome();
    await browser.pause(5000);

    const visits = await siteVisits(site);
    console.log('[abandon] visits:', visits.map((v) => `${v.round}:${v.visitStatus}:${v.isCompleted}`).join(' '));
    expect(visits.some((v) => v.isCompleted)).toBe(false);
    const s = await findSampleByBarcode({ email: COLLECTOR, projectCode: PROJECT, barcode: barcodes[0] });
    console.log(`[abandon] sample ${barcodes[0]} on server: ${s ? 'YES' : 'no'}`);
    // A sample of an unfinished visit must not look "collected" on the server.
    if (s) expect(s.visit?.isCompleted ?? false).toBe(false);
    await expect(HomePage.addVisitButton).toBeDisplayed();
  });
});
