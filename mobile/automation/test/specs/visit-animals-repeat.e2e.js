import VisitFlow from '../pageobjects/visit-flow.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { byDesc, readWholeScreen } from '../support/ui.js';
import { waitForSampleOnServer } from '../support/api.js';
import { createSite, siteVisits, siteAnimals, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import {
  COLLECTOR, PROJECT, runId, animalData, fillAnimal, collectBatch,
  startVisitViaAddVisit, reviewAndSubmit, recoverToHome, readyOnHome,
} from '../flows/visit.flow.js';

// The SAME animal again in a later round - the ways a collector really does it
// (added 2026-11-30, combination cases A2 / A3):
//
//  A2a  round 2: the old tag TYPED by hand (what happens whenever the phone is
//       offline - the "Choose Animal ID" list then only offers "Add new
//       animal") with CHANGED details (older, fever gone, now vaccinated).
//  A2b  round 2: the same tag typed in different capitals ("same-x" vs "SAME-X").
//  A3   round 2: the old animal PICKED from the list - can its details be
//       updated (fever, vaccination change between rounds)?
//
// Server behaviour (samples.service.ts): an animal is matched by its exact
// tag at the site; a match is re-used AS IT IS (the new answers are not
// stored); fever / vaccination / milk are stored once per animal, not per visit.
const sampleOf = (barcode) => waitForSampleOnServer({ email: COLLECTOR, projectCode: PROJECT, barcode });
const oneBlood = (prefix) => collectBatch(['Blood'], prefix, { replicate: false });

async function roundOne(site, cow, run) {
  await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 1 ${run}` });
  await fillAnimal(cow);
  await VisitFlow.continueToSamples();
  const r1 = await oneBlood(`P${run}`);
  await reviewAndSubmit();
  await browser.waitUntil(async () => (await siteVisits(site)).some((v) => v.isCompleted), { timeout: 30000, timeoutMsg: 'round 1 not completed' });
  await recoverToHome();
  await readyOnHome();
  return r1;
}

async function roundTwoDone(site) {
  await browser.waitUntil(async () => (await siteVisits(site)).filter((v) => v.isCompleted).length >= 2, {
    timeout: 30000, timeoutMsg: 'round 2 not completed on the server',
  });
}

describe('Animals - the same animal again in round 2 (typed / capitals / picked)', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(readyOnHome);
  afterEach(recoverToHome);

  // A2a - one record (good), but are the round-2 observations kept?
  let a2;
  it('A2a: same tag TYPED by hand in round 2 - still ONE animal, round-2 samples linked to it', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('Retyped tag'), disease: 'FMD', interval: 1 });
    const cow = animalData('FMD', `TYPED-${run}`); // fever yes, 4y 6m, Vaccinated within 1 year
    const r1 = await roundOne(site, cow, run);
    const [first] = await siteAnimals(site);

    // round 2: "Add new animal", same tag, CHANGED details
    const later = animalData('FMD', cow.id, {
      ageYears: 5, ageMonths: 0, vaccination: 'Vaccinated before 1 year',
      livestock: { diseaseHistory: [], milkWithin: 3, milkBefore: 12, fever: false, vectors: [] },
    });
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 2 typed ${run}` });
    await fillAnimal(later);
    await browser.saveScreenshot('./screenshots/a2-same-tag-typed.png');
    const warning = (await readWholeScreen()).match(/already|exists|duplicate|registered/i)?.[0] ?? null;
    console.log(`[A2a] warning shown when the same tag is typed: ${warning ?? 'none'}`);
    await VisitFlow.continueToSamples();
    const r2 = await oneBlood(`Q${run}`);
    await reviewAndSubmit();
    await roundTwoDone(site);

    const animals = await siteAnimals(site);
    console.log(`[A2a] animals at the site: ${animals.length} -> ${JSON.stringify(animals.map((x) => ({ tag: x.animalTagId, age: `${x.ageYears}y${x.ageMonths}m`, vacc: x.vaccinationStage, fever: x.feverObserved, milk: x.averageMilkProductionPerDayWithinOneYear })))}`);
    expect(animals.length).toBe(1); // no duplicate
    expect((await sampleOf(r1.barcodes[0])).animalMetadataId).toBe(first.id);
    expect((await sampleOf(r2.barcodes[0])).animalMetadataId).toBe(first.id);
    a2 = { saved: animals[0], later };
  });

  it('KNOWN BUG F57: the round-2 answers typed for the animal (age 5y, fever No, vaccinated before 1 year, milk 3) are kept somewhere', async () => {
    if (!a2) throw new Error('A2a did not finish - see the test above');
    const s = a2.saved;
    const kept = { age: s.ageYears === 5, fever: s.feverObserved === false, vaccination: s.vaccinationStage === a2.later.vaccination, milk: Number(s.averageMilkProductionPerDayWithinOneYear) === 3 };
    console.log(`[A2a] round-2 answers stored on the animal: ${JSON.stringify(kept)}`);
    expect(Object.values(kept).some(Boolean)).toBe(true);
  });

  it('KNOWN BUG F61 (A2b): the same tag in different capitals ("same-…" vs "SAME-…") is treated as the same animal (or warned)', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('Tag case'), disease: 'FMD', interval: 1 });
    const cow = animalData('FMD', `SAME-${run}`);
    await roundOne(site, cow, run);
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 2 lower ${run}` });
    await fillAnimal(animalData('FMD', cow.id.toLowerCase()));
    await VisitFlow.continueToSamples();
    await oneBlood(`L${run}`);
    await reviewAndSubmit();
    await roundTwoDone(site);
    const animals = await siteAnimals(site);
    console.log(`[A2b] animals at the site: ${animals.map((x) => x.animalTagId).join(', ')}`);
    expect(animals.length).toBe(1);
  });

  it('KNOWN BUG F57 (A3): picking the round-1 animal in round 2 still lets the collector update fever / vaccination', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('Pick update'), disease: 'FMD', interval: 1 });
    const cow = animalData('FMD', `PICK-${run}`);
    await roundOne(site, cow, run);
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 2 pick ${run}` });
    await VisitFlow.pickExistingAnimal(cow.id);
    await browser.saveScreenshot('./screenshots/a3-existing-animal-picked.png');
    const screen = await readWholeScreen();
    console.log(`[A3] screen after picking the round-1 animal:\n${screen}`);
    const editable = {
      fever: await byDesc('Fever Observed?').isExisting(),
      vaccination: await byDesc('Vaccination Stage').isExisting(),
      age: await byDesc('Age (Years)').isExisting(),
    };
    console.log(`[A3] editable fields shown: ${JSON.stringify(editable)}`);
    // finish the visit so nothing is left as a draft
    await VisitFlow.useSelectedAnimal();
    await oneBlood(`K${run}`);
    await reviewAndSubmit();
    expect(editable.fever || editable.vaccination).toBe(true);
  });
});
