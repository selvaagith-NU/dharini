import VisitFlow from '../pageobjects/visit-flow.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { byDesc } from '../support/ui.js';
import { waitForSampleOnServer } from '../support/api.js';
import { createSite, siteVisits, siteAnimals, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import {
  COLLECTOR, PROJECT, runId, animalData, fillAnimal, collectBatch, startVisitViaAddVisit,
  reviewAndSubmit, recoverToHome, readyOnHome,
} from '../flows/visit.flow.js';

// KNOWN BUG F56 (Medium): the same sample type taken twice from the SAME
// animal in ONE visit - no warning, saved as two independent lab samples.
// Found by QA in the demo app (30 Nov) and reproduced on staging with
// tools/explore-same-animal-twice.explore.js; this is the regression check.
//
// Round 1: cow C + Blood. Round 2: pick C (existing) + Blood, then "Add
// another animal" -> C again -> Blood again.
// Correct behaviour (either is fine): C is not offered a second time, OR the
// app warns / refuses the second Blood (the replicate option exists for this).
// The check is on the SERVER: round 2 holds at most ONE Blood sample of C.
const oneBlood = (prefix) => collectBatch(['Blood'], prefix, { replicate: false });

describe('Visits - the same animal twice in one visit', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  afterEach(async () => { await recoverToHome(); });

  it('KNOWN BUG F56: the same sample type is not collected twice from the same animal in one visit', async () => {
    await readyOnHome();
    const run = runId();
    const site = await createSite({ name: uniqueName('Same animal'), disease: 'FMD', interval: 1 });
    const cow = animalData('FMD', `SAME-${run}`);

    // round 1: the cow + Blood
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 1 ${run}` });
    await fillAnimal(cow);
    await VisitFlow.continueToSamples();
    await oneBlood(`S1${run}`);
    await reviewAndSubmit();
    await browser.waitUntil(async () => (await siteVisits(site)).some((v) => v.isCompleted), { timeout: 60000 });
    await recoverToHome();
    await readyOnHome();

    // round 2: the existing cow + Blood
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 2 ${run}` });
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    await VisitFlow.pickExistingAnimal(cow.id);
    await VisitFlow.useSelectedAnimal();
    const first = await oneBlood(`S2A${run}`);

    // "Add another animal" -> the SAME cow again
    await VisitFlow.addAnotherAnimalButton.click();
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    const offered = await VisitFlow.existingAnimalOptions().catch(() => []);
    const offeredAgain = JSON.stringify(offered).includes(cow.id);
    console.log(`[F56] "Add another animal" offers the cow already in this visit again: ${offeredAgain}`);
    let second = { barcodes: [] };
    if (offeredAgain) {
      await VisitFlow.pickExistingAnimal(cow.id);
      await VisitFlow.useSelectedAnimal();
      second = await oneBlood(`S2B${run}`).catch((e) => { console.log(`[F56] second Blood refused: ${e.message.slice(0, 120)}`); return { barcodes: [] }; });
      await browser.saveScreenshot('./screenshots/f56-second-blood-same-animal.png');
    }
    await reviewAndSubmit();
    await browser.waitUntil(async () => (await siteVisits(site)).filter((v) => v.isCompleted).length >= 2, { timeout: 60000 });

    // server: Blood samples of the cow in round 2
    const animals = await siteAnimals(site);
    const cowIds = animals.filter((a) => (a.animalTagId ?? '').toLowerCase() === cow.id.toLowerCase()).map((a) => a.id);
    const round2 = [];
    for (const code of [...first.barcodes, ...second.barcodes]) {
      const s = await waitForSampleOnServer({ email: COLLECTOR, projectCode: PROJECT, barcode: code }).catch(() => null);
      if (s && cowIds.includes(s.animalMetadataId)) round2.push(code);
    }
    console.log(`[F56] round 2 Blood samples of cow ${cow.id} on the server: ${round2.length} (${round2.join(', ')}); animal records with that tag: ${cowIds.length}`);
    expect(round2.length).toBeLessThanOrEqual(1);
  });
});
