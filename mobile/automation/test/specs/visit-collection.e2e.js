import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, waitUntilOnline } from '../support/ui.js';
import { waitForSampleOnServer } from '../support/api.js';
import { createSite, waitForVisit, siteAnimals, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import {
  COLLECTOR, PROJECT, runId, AI_ANSWERS, LIVESTOCK_ANSWERS, SAMPLES,
  animalData, fillAnimal, collectBatch, startVisitViaAddVisit, reviewAndSubmit, tap,
  expectAnimalSaved, recoverToHome,
} from '../flows/visit.flow.js';

// Every collection type (Clinical only / Environmental only / Both, starting
// with either) for AI, FMD and LSD sites - filling EVERY field each time - and
// checking on the SERVER that the visit, every sample, the typed answers, the
// animal's details and the "Visited by" people were saved.
//
// Each test creates its own site (through the API) so tests never depend on
// each other.

// Full visit through "Add Visit". collection: 'Clinical samples' |
// 'Environmental samples' | 'Both'; startWith only for Both.
async function fullVisit({ disease, collection, startWith }) {
  const run = runId();
  const site = await createSite({ name: uniqueName(`${disease} ${collection.split(' ')[0]}`), disease });
  const barcodes = [];
  let envDataFilled = false;
  let animal;

  await startVisitViaAddVisit({ site, disease, collection, startWith, comment: `auto visit ${run}` });

  const order =
    collection === 'Both' ? (startWith === 'Clinical samples' ? ['clinical', 'environmental'] : ['environmental', 'clinical'])
      : [collection === 'Clinical samples' ? 'clinical' : 'environmental'];

  for (const [i, kind] of order.entries()) {
    if (i > 0) await tap('Continue to', { startsWith: true }); // "Continue to Environmental" / "...Clinical"
    let batch;
    if (kind === 'clinical') {
      animal = animalData(disease, `TAG-${run}`);
      await fillAnimal(animal);
      await VisitFlow.continueToSamples();
      batch = await collectBatch(SAMPLES[disease].clinical, `C${run}`);
    } else {
      await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
      batch = await collectBatch(SAMPLES[disease].environmental, `E${run}`);
    }
    barcodes.push(...batch.barcodes);
    envDataFilled = envDataFilled || batch.envFilled;
  }

  const extraVisitors = await reviewAndSubmit();

  // ---- server checks
  const visit = await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
  expect(visit.visitStatus).toBe('completed');
  for (const b of barcodes) {
    const s = await waitForSampleOnServer({ email: COLLECTOR, projectCode: PROJECT, barcode: b });
    expect(s.visit?.id ?? visit.id).toBe(visit.id);
  }
  const answers = JSON.stringify(visit.diseaseQuestionnaireData ?? {});
  const expected = disease === 'AI' ? [AI_ANSWERS.sheds, AI_ANSWERS.shedCapacity, AI_ANSWERS.birds, AI_ANSWERS.farmCapacity, AI_ANSWERS.farmSize] : [LIVESTOCK_ANSWERS.herdSize, LIVESTOCK_ANSWERS.totalAnimals];
  for (const n of expected) expect(answers).toContain(String(n));
  expect((visit.visitedByIds ?? []).length).toBe(1 + extraVisitors);
  if (animal) {
    const animals = await siteAnimals(site);
    expect(animals.length).toBe(1);
    expectAnimalSaved(animals[0], animal);
  }
  // Whether the "Environmental Data" answers were saved is checked in its own
  // KNOWN BUG test below (F18), so this flow test shows the rest is fine.
  return { site, visit, barcodes, envDataFilled };
}

// ---------------------------------------------------------------- tests

describe('Visit - every collection type, every field', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });

  beforeEach(async () => {
    if ((await driver.queryAppState(APP_ID)) !== 4) await driver.activateApp(APP_ID);
    await HomePage.homeTab.click().catch(() => {});
    await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 20000 });
    await waitUntilOnline();
  });

  afterEach(recoverToHome);

  it('AI - Clinical only', async () => {
    await fullVisit({ disease: 'AI', collection: 'Clinical samples' });
  });
  it('AI - Environmental only', async () => {
    await fullVisit({ disease: 'AI', collection: 'Environmental samples' });
  });
  it('AI - Both, starting with Clinical', async () => {
    await fullVisit({ disease: 'AI', collection: 'Both', startWith: 'Clinical samples' });
  });
  it('AI - Both, starting with Environmental', async () => {
    await fullVisit({ disease: 'AI', collection: 'Both', startWith: 'Environmental samples' });
  });
  it('FMD - Clinical only', async () => {
    await fullVisit({ disease: 'FMD', collection: 'Clinical samples' });
  });
  it('FMD - Environmental only', async () => {
    await fullVisit({ disease: 'FMD', collection: 'Environmental samples' });
  });
  it('FMD - Both, starting with Clinical', async () => {
    await fullVisit({ disease: 'FMD', collection: 'Both', startWith: 'Clinical samples' });
  });
  it('FMD - Both, starting with Environmental', async () => {
    await fullVisit({ disease: 'FMD', collection: 'Both', startWith: 'Environmental samples' });
  });
  it('LSD - Both, starting with Clinical', async () => {
    await fullVisit({ disease: 'LSD', collection: 'Both', startWith: 'Clinical samples' });
  });

  // F18 (found 2026-11-29): the "Environmental Data" screen (shown for Feed)
  // is filled - Type of Feed, Feed Source, Shared between farms, Storage;
  // screenshot screenshots/environmental-data-filled.png - but after Submit the
  // visit's environmentalQuestionnaireData (and the samples' details) are
  // empty on the server. Red until the app is fixed.
  it('KNOWN BUG F18: "Environmental Data" answers (Feed) are saved with the visit', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('AI envdata'), disease: 'AI' });
    await startVisitViaAddVisit({ site, disease: 'AI', collection: 'Environmental samples' });
    await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
    const batch = await collectBatch(['Feed'], `N${run}`, { replicate: false });
    expect(batch.envFilled).toBe(true); // the screen appeared and was filled
    await reviewAndSubmit();
    const visit = await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    console.log('[F18] environmentalQuestionnaireData =', JSON.stringify(visit.environmentalQuestionnaireData));
    expect(Object.keys(visit.environmentalQuestionnaireData ?? {}).length).toBeGreaterThan(0);
  });
});
