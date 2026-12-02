import { loginAs } from '../flows/login.flow.js';
import VisitFlow, { tapByLabel as tap } from '../pageobjects/visit-flow.page.js';
import { resetApp } from '../support/app.js';
import { byDesc, controlBelow, scrollIntoView } from '../support/ui.js';
import { waitForSampleOnServer } from '../support/api.js';
import { createSite, siteVisits, siteAnimals, waitForVisit, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import {
  COLLECTOR, PROJECT, runId, SAMPLES, animalData, fillAnimal, collectBatch,
  startVisitViaAddVisit, reviewAndSubmit, expectAnimalSaved, recoverToHome, readyOnHome,
} from '../flows/visit.flow.js';

// Animals across a visit and across rounds:
//  - several animals in ONE visit, each with its own samples (a site has many
//    animals; environmental samples are common to the site);
//  - round 2: the animal recorded in round 1 is offered under "Choose Animal ID",
//    pre-fills the form, and the new samples point at the SAME animal record;
//  - an existing animal and a new one in the same round-2 visit;
//  - edge cases: no Animal ID, contradictory Disease History.
// Every check that matters is made on the SERVER.

const sampleOf = (barcode) => waitForSampleOnServer({ email: COLLECTOR, projectCode: PROJECT, barcode });

// One clinical "batch" for an animal: one sample type, no replicate (keeps
// these tests focused on the animal; full sample details are covered in
// visit-collection.e2e.js).
const oneSample = (disease, prefix) => collectBatch([SAMPLES[disease].clinical[0]], prefix, { replicate: false });

describe('Visit - animals: several per visit, reuse in round 2', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });

  beforeEach(readyOnHome);
  afterEach(recoverToHome);

  it('FMD: two animals in one visit - each animal saved with every field, each sample linked to its own animal', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('FMD 2 animals'), disease: 'FMD' });
    const cow = animalData('FMD', `COW-A-${run}`);
    const bull = animalData('FMD', `COW-B-${run}`, {
      gender: 'Male', breed: 'Ongole', ageYears: 7, ageMonths: 1, vaccination: 'Vaccinated before 1 year',
      livestock: { diseaseHistory: ['LSD-before 1 year'], milkWithin: 0, milkBefore: 0, fever: false, vectors: ['Ticks'] },
    });

    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `two animals ${run}` });
    await fillAnimal(cow);
    await VisitFlow.continueToSamples();
    const a = await oneSample('FMD', `A${run}`);

    await expect(VisitFlow.addAnotherAnimalButton).toBeExisting();
    await VisitFlow.addAnotherAnimalButton.click();
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    await fillAnimal(bull);
    await VisitFlow.continueToSamples();
    const b = await oneSample('FMD', `B${run}`);

    await reviewAndSubmit();

    const visit = await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    const animals = await siteAnimals(site);
    expect(animals.length).toBe(2);
    const savedCow = animals.find((x) => x.animalTagId === cow.id);
    const savedBull = animals.find((x) => x.animalTagId === bull.id);
    expectAnimalSaved(savedCow, cow);
    expectAnimalSaved(savedBull, bull);
    for (const code of a.barcodes) expect((await sampleOf(code)).animalMetadataId).toBe(savedCow.id);
    for (const code of b.barcodes) expect((await sampleOf(code)).animalMetadataId).toBe(savedBull.id);
    expect(savedCow.visitId ?? visit.id).toBe(visit.id);
  });

  it('AI: two birds + common environmental samples in one visit (Both)', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('AI 2 birds'), disease: 'AI' });
    const bird1 = animalData('AI', `BIRD-1-${run}`);
    const bird2 = animalData('AI', `BIRD-2-${run}`, { breed: 'Layer', ageYears: 0, ageMonths: 9, vaccination: 'Not Vaccinated', signs: { feed: false, water: true, eggs: false } });

    await startVisitViaAddVisit({ site, disease: 'AI', collection: 'Both', startWith: 'Clinical samples', comment: `two birds ${run}` });
    await fillAnimal(bird1);
    await VisitFlow.continueToSamples();
    const s1 = await oneSample('AI', `P${run}`);
    await VisitFlow.addAnotherAnimalButton.click();
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    await fillAnimal(bird2);
    await VisitFlow.continueToSamples();
    const s2 = await oneSample('AI', `Q${run}`);
    // environmental: once for the whole site ("Air" - no extra data screen)
    await VisitFlow.continueToEnvironmental();
    const env = await collectBatch(['Air'], `E${run}`, { replicate: false });

    await reviewAndSubmit();

    const visit = await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    const animals = await siteAnimals(site);
    expect(animals.length).toBe(2);
    const b1 = animals.find((x) => x.birdId === bird1.id);
    const b2 = animals.find((x) => x.birdId === bird2.id);
    expectAnimalSaved(b1, bird1);
    expectAnimalSaved(b2, bird2);
    for (const code of s1.barcodes) expect((await sampleOf(code)).animalMetadataId).toBe(b1.id);
    for (const code of s2.barcodes) expect((await sampleOf(code)).animalMetadataId).toBe(b2.id);
    // the environmental sample belongs to the visit, not to a bird
    for (const code of env.barcodes) {
      const s = await sampleOf(code);
      expect(s.animalMetadataId ?? null).toBeNull();
      expect(s.visit?.id ?? visit.id).toBe(visit.id);
    }
  });

  it('Round 2: the round-1 animal is offered, pre-fills the form, and its new samples link to the SAME animal record', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('FMD round2'), disease: 'FMD', interval: 1 });
    const cow = animalData('FMD', `R2-${run}`);

    // round 1
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 1 ${run}` });
    await fillAnimal(cow);
    await VisitFlow.continueToSamples();
    const r1 = await oneSample('FMD', `F${run}`);
    await reviewAndSubmit();
    await waitForVisit(site, (v) => v.isCompleted, { what: 'round 1 completed' });
    const [saved] = await siteAnimals(site);
    expectAnimalSaved(saved, cow);
    await recoverToHome();
    await readyOnHome();

    // round 2 - choose the existing animal
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 2 ${run}` });
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    const offered = await VisitFlow.existingAnimalOptions();
    console.log('[round2] Choose Animal ID offers:', offered);
    expect(offered.some((o) => o.includes(cow.id))).toBe(true);
    await VisitFlow.pickExistingAnimal(cow.id);
    // round-1 details are shown again in the "Reusing registered site metadata" summary
    await browser.saveScreenshot('./screenshots/round2-existing-animal-picked.png');
    const summary = await VisitFlow.selectedAnimalSummary();
    console.log('[round2] summary:', summary);
    expect(summary['Animal Tag ID']).toBe(cow.id);
    expect(summary.Breed).toBe(cow.breed);
    expect(summary.Gender).toBe(cow.gender);
    expect(summary.Age).toBe(`${cow.ageYears}y ${cow.ageMonths}m`);
    expect(summary.Vaccination).toBe(cow.vaccination);
    expect(summary['Fever Observed']).toBe('Yes');
    await VisitFlow.useSelectedAnimal();
    const r2 = await oneSample('FMD', `G${run}`);
    await reviewAndSubmit();

    const done = await browser.waitUntil(async () => {
      const c = (await siteVisits(site)).filter((v) => v.isCompleted);
      return c.length >= 2 ? c : false;
    }, { timeout: 30000, timeoutMsg: 'The round-2 visit was not completed on the server' });
    expect(done[0].id).not.toBe(done[1].id);
    // still ONE animal at the site - not a duplicate
    const animals = await siteAnimals(site);
    expect(animals.length).toBe(1);
    expect((await sampleOf(r1.barcodes[0])).animalMetadataId).toBe(saved.id);
    expect((await sampleOf(r2.barcodes[0])).animalMetadataId).toBe(saved.id);
  });

  it('Round 2: an existing animal AND a new animal in the same visit', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('FMD old+new'), disease: 'FMD', interval: 1 });
    const oldCow = animalData('FMD', `OLD-${run}`);
    const newCow = animalData('FMD', `NEW-${run}`, { gender: 'Male', breed: 'Hallikar' });

    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples' });
    await fillAnimal(oldCow);
    await VisitFlow.continueToSamples();
    await oneSample('FMD', `H${run}`);
    await reviewAndSubmit();
    await waitForVisit(site, (v) => v.isCompleted, { what: 'round 1 completed' });
    await recoverToHome();
    await readyOnHome();

    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples' });
    await VisitFlow.pickExistingAnimal(oldCow.id);
    await VisitFlow.useSelectedAnimal();
    const s1 = await oneSample('FMD', `I${run}`);
    await VisitFlow.addAnotherAnimalButton.click();
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    await fillAnimal(newCow);
    await VisitFlow.continueToSamples();
    const s2 = await oneSample('FMD', `J${run}`);
    await reviewAndSubmit();

    await browser.waitUntil(async () => (await siteVisits(site)).filter((v) => v.isCompleted).length >= 2, {
      timeout: 30000, timeoutMsg: 'The second visit was not completed on the server',
    });
    const animals = await siteAnimals(site);
    expect(animals.length).toBe(2);
    const o = animals.find((x) => x.animalTagId === oldCow.id);
    const n = animals.find((x) => x.animalTagId === newCow.id);
    expectAnimalSaved(n, newCow);
    expect((await sampleOf(s1.barcodes[0])).animalMetadataId).toBe(o.id);
    expect((await sampleOf(s2.barcodes[0])).animalMetadataId).toBe(n.id);
  });

  // The Animal ID is optional in the app, but without it the animal is stored
  // with no ID and shows as "Unknown" - it cannot be picked again reliably in
  // round 2. Expected: the app asks for the ID before continuing.
  it('KNOWN BUG F20: Animal Tag ID left empty should be asked for (today it is accepted)', async () => {
    const site = await createSite({ name: uniqueName('FMD no tag'), disease: 'FMD' });
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples' });
    await fillAnimal(animalData('FMD', undefined));
    await closeAndTryContinue();
    const blocked = await byDesc('Animal/Bird Metadata').isExisting();
    if (!blocked) await browser.saveScreenshot('./screenshots/no-animal-id-accepted.png');
    expect(blocked).toBe(true);
  });

  // "No history" and "FMD-within 1 year" contradict each other, but the sheet
  // lets both be ticked (seen on the emulator and on a real phone).
  it('KNOWN BUG F21: Disease History should not allow "No history" together with a disease', async () => {
    const site = await createSite({ name: uniqueName('FMD history'), disease: 'FMD' });
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples' });
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    await scrollIntoView(() => byDesc('Disease History'), { label: '"Disease History"' });
    await (await controlBelow('Disease History')).click();
    await browser.pause(800);
    await tap('No history');
    await tap('FMD-within 1 year');
    await tap('Done');
    await browser.pause(800);
    const both = (await byDesc('No history').isExisting()) && (await byDesc('FMD-within 1 year').isExisting());
    if (both) await browser.saveScreenshot('./screenshots/disease-history-contradiction.png');
    expect(both).toBe(false);
  });
});

// Is `text` visible anywhere - as a label, or typed into a field? Scrolls down
// the page once if not seen at first.
async function shownOnScreen(text) {
  const find = async () =>
    (await $$(`android=new UiSelector().descriptionContains("${text}")`)).length > 0 ||
    (await $$(`//android.widget.EditText[contains(@text,"${text}")]`)).length > 0;
  for (let i = 0; i < 6; i++) {
    if (await find()) return true;
    const { height } = await driver.getWindowSize();
    await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.4), direction: 'down', percent: 0.7 });
    await browser.pause(400);
  }
  return false;
}

async function closeAndTryContinue() {
  const btn = await scrollIntoView(() => byDesc('Continue to Sample Selection'), { label: '"Continue to Sample Selection"' });
  await btn.click();
  await browser.pause(2500);
}
