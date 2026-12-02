// Shared steps for visit tests (Add Visit -> ... -> Submit), so every visit
// spec fills the forms the same, complete way.
import VisitFlow, { tapByLabel as tap } from '../pageobjects/visit-flow.page.js';
import HomePage from '../pageobjects/home.page.js';
import { loginAs } from './login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, scrollIntoView, waitUntilOnline } from '../support/ui.js';

export const COLLECTOR = 'e2e-collector2@example.com';
export const PROJECT = 'E2E-001';
export const runId = () => Date.now().toString(36).toUpperCase();

// Distinctive numbers, so they can be found again in the saved answers.
export const AI_ANSWERS = {
  sheds: 7, shedCapacity: 1500, birds: 1234, farmCapacity: 9000, farmSize: 35,
  mortality: 'Yes', activeInfections: 'Yes', activeCount: 2, suspected: 'Yes', suspectedCount: 3,
};
export const LIVESTOCK_ANSWERS = { species: 'Cattle', herdSize: 41, totalAnimals: 57, activeInfections: 'Yes', suspected: 'No' };

export const SAMPLES = {
  AI: { clinical: ['Blood', 'Cloacal Swab'], environmental: ['Air', 'Feed'] },
  FMD: { clinical: ['Blood', 'Saliva'], environmental: ['Dung Pile', 'Feed'] },
  LSD: { clinical: ['Blood', 'Blood Serum'], environmental: ['Dung Pile', 'Feed'] },
};

export const DISEASE_LABEL = {
  AI: 'AI - Avian Influenza',
  FMD: 'FMD - Foot & Mouth Disease',
  LSD: 'LSD - Lumpy Skin Disease',
};

// The default animal for a disease; override any field.
export function animalData(disease, tag, overrides = {}) {
  if (disease === 'AI') {
    return { idLabel: 'Bird ID', id: tag, ageYears: 1, ageMonths: 4, breed: 'Broiler', species: 'Chicken', vaccination: 'Vaccinated', signs: { feed: true, water: true, eggs: true }, ...overrides };
  }
  return {
    idLabel: 'Animal Tag ID', id: tag, ageYears: 4, ageMonths: 6, breed: 'Gir', species: 'Cattle', gender: 'Female', vaccination: 'Vaccinated within 1 year',
    livestock: { diseaseHistory: [`${disease}-within 1 year`], milkWithin: 12, milkBefore: 10, fever: true, vectors: ['Ticks', 'Flies'] },
    ...overrides,
  };
}

// Fill the Animal/Bird Metadata form with `a` (from animalData()).
export async function fillAnimal(a) {
  await VisitFlow.fillAnimal(a);
  if (a.signs) await VisitFlow.fillBirdSigns(a.signs);
  if (a.livestock) await VisitFlow.fillLivestockAnimal(a.livestock);
}

// One "batch" of samples: the types, barcodes, quantity + unit + comment on
// two samples, plus a replicate on the first. Returns
// { barcodes, envFilled } (envFilled: an "Environmental Data" screen was filled).
export async function collectBatch(types, prefix, { replicate = true } = {}) {
  for (const t of types) await VisitFlow.addSamples(t, 1);
  expect(await VisitFlow.totalSelected()).toBe(types.length);
  await VisitFlow.proceed();
  const envFilled = await VisitFlow.fillEnvironmentalDataIfShown();
  const barcodes = types.map((_, i) => `${prefix}${i}`);
  await VisitFlow.generateBarcodes(barcodes);
  if (replicate) {
    expect(await VisitFlow.addReplicateManually(`${prefix}R`, 0)).toBeNull();
    barcodes.push(`${prefix}R`);
  }
  await VisitFlow.fillNextSampleDetails({ quantity: 5, unit: 'mL (millilitre)', comment: 'auto: first sample' });
  if (types.length > 1) await VisitFlow.fillNextSampleDetails({ quantity: 2, unit: 'g (gram)', comment: 'auto: second sample' });
  await VisitFlow.saveAndContinue();
  return { barcodes, envFilled };
}

// Tick every not-yet-ticked person in "Visited by". Returns how many were ticked.
export async function tickAllVisitors() {
  await scrollIntoView(() => byDesc('Visited by', {}), { label: '"Visited by"' }).catch(() => {});
  const { height } = await driver.getWindowSize();
  await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.5), direction: 'down', percent: 1 });
  let ticked = 0;
  for (const box of await $$('//android.widget.CheckBox')) {
    if ((await box.getAttribute('checked')) === 'false' && (await box.getAttribute('enabled')) === 'true') {
      await box.click();
      await browser.pause(300);
      ticked++;
    }
  }
  return ticked;
}

// Add Visit -> site -> disease + every question -> comment -> Guidelines ->
// collection type. Ends on the first collection screen.
export async function startVisitViaAddVisit({ site, disease, collection, startWith, comment }) {
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await answerVisitDetails({ disease, collection, startWith, comment });
}

// From "Add Visit Details" to the first collection screen.
export async function answerVisitDetails({ disease, collection, startWith, comment }) {
  await VisitFlow.tickDisease(DISEASE_LABEL[disease]);
  if (disease === 'AI') await VisitFlow.fillAiQuestions(AI_ANSWERS);
  else await VisitFlow.fillLivestockQuestions(LIVESTOCK_ANSWERS);
  if (comment) await VisitFlow.setVisitComment(comment);
  await VisitFlow.proceed();
  await VisitFlow.passGuidelines();
  await VisitFlow.chooseCollection(collection, startWith);
}

// Shortest valid visit from "Add Visit Details": AI, environmental only, one
// Air sample, submit. Returns the barcode used.
export async function quickVisitFromDetails() {
  const id = runId();
  await VisitFlow.tickDisease(DISEASE_LABEL.AI);
  await VisitFlow.proceed();
  await VisitFlow.passGuidelines();
  await VisitFlow.chooseCollection('Environmental samples');
  await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
  await VisitFlow.addSamples('Air', 1);
  await VisitFlow.proceed();
  await VisitFlow.generateBarcodes([`Q${id}`]);
  await VisitFlow.saveAndContinue();
  await VisitFlow.reviewVisit();
  await VisitFlow.submit();
  return `Q${id}`;
}

// Review -> tick every visitor -> Submit. Returns how many extra visitors were ticked.
export async function reviewAndSubmit() {
  await VisitFlow.reviewVisit();
  const extra = await tickAllVisitors();
  await VisitFlow.submit();
  await expect(byDesc('Deliver Samples to Lab')).toBeExisting();
  return extra;
}

// Every field typed on the animal form must be on the server
// (`saved` = one record from siteAnimals(), `a` = what animalData() returned).
export function expectAnimalSaved(saved, a) {
  expect(saved).toBeDefined();
  expect(a.idLabel === 'Bird ID' ? saved.birdId : saved.animalTagId).toBe(a.id);
  expect(saved.breed).toBe(a.breed);
  expect(Number(saved.ageYears)).toBe(a.ageYears);
  expect(Number(saved.ageMonths)).toBe(a.ageMonths);
  expect(saved.species?.name).toBe(a.species);
  expect(saved.vaccinationStage).toBe(a.vaccination);
  if (a.gender) expect(saved.gender).toBe(a.gender);
  if (a.signs) {
    expect(saved.dropInFeedIntake).toBe(!!a.signs.feed);
    expect(saved.dropInWaterIntake).toBe(!!a.signs.water);
    expect(saved.dropInEggProduction).toBe(!!a.signs.eggs);
  }
  if (a.livestock) {
    expect([...(saved.diseaseHistory ?? [])].sort()).toEqual([...a.livestock.diseaseHistory].sort());
    expect(Number(saved.averageMilkProductionPerDayWithinOneYear)).toBe(a.livestock.milkWithin);
    expect(Number(saved.averageMilkProductionPerDayBeforeOneYear)).toBe(a.livestock.milkBefore);
    expect(saved.feverObserved).toBe(!!a.livestock.fever);
    expect([...(saved.vectors ?? [])].sort()).toEqual([...a.livestock.vectors].sort());
  }
}

// Get back to Home after a test, whatever screen it stopped on.
export async function recoverToHome() {
  for (let i = 0; i < 6; i++) {
    if ((await driver.queryAppState(APP_ID)) !== 4) await driver.activateApp(APP_ID);
    if (await HomePage.addVisitButton.isDisplayed().catch(() => false)) return;
    if (await byDesc('Back to Home').isExisting().catch(() => false)) await byDesc('Back to Home').click();
    else if (await HomePage.homeTab.isDisplayed().catch(() => false)) await HomePage.homeTab.click();
    else await (await $$('~Back'))[0]?.click().catch(() => driver.back());
    await browser.pause(1000);
  }
  if (!(await HomePage.addVisitButton.isDisplayed().catch(() => false))) {
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  }
}

// After the app is closed and reopened it can open on "Select a project" even
// for a user with ONE project (F31). Pick the test project and continue.
// Returns true if the picker was shown.
export async function passProjectPickerIfShown({ waitForStart = true } = {}) {
  // Right after (re)opening the app: wait until it has started - either Home
  // or the project picker shows. Elsewhere just look once.
  const picker = await byDesc('Select a project');
  if (waitForStart) {
    await browser
      .waitUntil(async () => (await picker.isExisting()) || (await HomePage.addVisitButton.isExisting()), { timeout: 30000, interval: 700 })
      .catch(() => {});
  }
  const shown = await picker.isExisting();
  if (!shown) return false;
  console.log('[app] reopened on "Select a project" (F31) - choosing', PROJECT);
  await (await $$(`android=new UiSelector().descriptionContains("${PROJECT}")`))[0].click();
  await browser.pause(2000);
  if (await byDesc('Get Started').isExisting().catch(() => false)) await byDesc('Get Started').click();
  return true;
}

// Before each visit test: app open, on Home, online.
export async function readyOnHome() {
  const wasClosed = (await driver.queryAppState(APP_ID)) !== 4;
  if (wasClosed) await driver.activateApp(APP_ID);
  await passProjectPickerIfShown({ waitForStart: wasClosed });
  await HomePage.homeTab.click().catch(() => {});
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 20000 });
  await waitUntilOnline();
}

export { tap };
