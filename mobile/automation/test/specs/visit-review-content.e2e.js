import VisitFlow from '../pageobjects/visit-flow.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { readWholeScreen, sectionOf } from '../support/ui.js';
import { createSite, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import {
  COLLECTOR, PROJECT, AI_ANSWERS, LIVESTOCK_ANSWERS, SAMPLES, runId, animalData, fillAnimal, collectBatch,
  startVisitViaAddVisit, tickAllVisitors, recoverToHome, readyOnHome, tap,
} from '../flows/visit.flow.js';

// Review Visit (the "Visit Details" screen before Submit): does it SHOW what
// the collector entered? Added 2026-11-30 after QA saw an AI review with a
// blank "Species & Herd" on a real phone (F47).
//
// One full visit per disease (Both, clinical first: 1 animal + 2 clinical +
// 2 environmental samples, a replicate, sample comments, a visit comment).
// The whole review is read top to bottom ONCE, the visit is submitted (no
// draft left behind), then each test checks one part of what was shown.
const shown = {};
const section = sectionOf;

async function visitUpToReview(disease) {
  const run = runId();
  const comment = `review check ${run}`;
  const site = await createSite({ name: uniqueName(`Review ${disease}`), disease });
  await startVisitViaAddVisit({ site, disease, collection: 'Both', startWith: 'Clinical samples', comment });
  const animal = animalData(disease, `TAG-${run}`);
  await fillAnimal(animal);
  await VisitFlow.continueToSamples();
  const clinical = await collectBatch(SAMPLES[disease].clinical, `C${run}`);
  await tap('Continue to', { startsWith: true });
  await $('~Select types and enter count per type').waitForExist({ timeout: 15000 });
  const env = await collectBatch(SAMPLES[disease].environmental, `E${run}`);
  await VisitFlow.reviewVisit();
  // The review fetches the phone's location first ("Fetching Location…"
  // spinner on the Submit button); wait for it so the screen is settled.
  await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
  await browser.waitUntil(async () => !(await $('android=new UiSelector().descriptionContains("Fetching Location")').isExisting().catch(() => true)), {
    timeout: 90000, interval: 3000, timeoutMsg: 'Review stayed on "Fetching Location…" for 90 s',
  });
  await browser.saveScreenshot(`./screenshots/review-${disease.toLowerCase()}-top.png`);
  const text = await readWholeScreen();
  console.log(`[review ${disease}] ----\n${text}\n---- end`);
  // submit, so the visit does not stay as a draft
  await tickAllVisitors();
  await VisitFlow.submit();
  await $('~Deliver Samples to Lab').waitForExist({ timeout: 30000 });
  return {
    site, animal, comment, text,
    // the replicate (…R) is shown as "Replicate included", not as its own row
    barcodes: [...clinical.barcodes, ...env.barcodes].filter((b) => !b.endsWith('R')),
  };
}

function need(disease) {
  if (!shown[disease]) throw new Error(`The ${disease} visit did not reach the review in the first test - see its error`);
  return shown[disease];
}

describe('Review Visit - shows what was entered', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(readyOnHome);
  afterEach(recoverToHome);

  // ---------------- AI ----------------
  it('AI: site, disease, the bird (ID, species, breed, age, vaccination), every sample + barcode, replicate, comments', async () => {
    const r = (shown.AI = await visitUpToReview('AI'));
    const t = r.text;
    expect(t).toContain(r.site.name);
    expect(t).toMatch(/DISEASE & HERD INFO/i); // shown in capitals
    expect(t).toMatch(/\bAI\b/);
    expect(t).toContain(`Animal 1 — ${r.animal.id}`);
    expect(t).toContain(r.animal.species); // Chicken
    expect(t).toContain(r.animal.breed); // Broiler
    expect(t).toContain(`Age: ${r.animal.ageYears}y ${r.animal.ageMonths}m`);
    expect(t).toContain(`Vaccination Stage: ${r.animal.vaccination}`);
    for (const s of [...SAMPLES.AI.clinical, ...SAMPLES.AI.environmental]) expect(t).toContain(s);
    for (const b of r.barcodes) expect(t).toContain(b);
    expect(t).toContain('Replicate included');
    expect(t).toContain('auto: first sample');
    expect(t).toContain(r.comment);
  });

  // F47: the review only knows how to show a species/herd list; an AI
  // poultry-farm visit has none, so "Species & Herd" is blank and the AI
  // answers (sheds, capacity, birds, farm size, mortality) are never shown.
  it('KNOWN BUG F47: AI review shows the AI answers (sheds, capacities, birds, farm size), not a blank "Species & Herd"', async () => {
    const t = need('AI').text;
    const herd = section(t, 'Species & Herd', 'Clinical Samples');
    console.log(`[F47] AI "Species & Herd" section: ${herd === null ? '(not shown)' : JSON.stringify(herd.trim())}`);
    const missing = ['shedCapacity', 'birds', 'farmCapacity'].map((k) => String(AI_ANSWERS[k])).filter((v) => !t.includes(v));
    console.log(`[F47] AI answers missing from the review: ${missing.join(', ') || 'none'}`);
    expect(missing).toEqual([]);
    if (herd !== null) expect(herd.trim()).not.toBe('');
  });

  // ---------------- FMD ----------------
  it('FMD: site, disease, species & herd size, the animal (tag, gender, vaccination, fever), every sample + barcode, comments', async () => {
    const r = (shown.FMD = await visitUpToReview('FMD'));
    const t = r.text;
    expect(t).toContain(r.site.name);
    expect(t).toMatch(/\bFMD\b/);
    const herd = section(t, 'Species & Herd', 'Clinical Samples') ?? '';
    console.log(`[review FMD] "Species & Herd" section: ${JSON.stringify(herd.trim())}`);
    expect(herd).toContain(LIVESTOCK_ANSWERS.species);
    expect(herd).toContain(String(LIVESTOCK_ANSWERS.herdSize));
    expect(t).toContain(`Animal 1 — ${r.animal.id}`);
    expect(t).toContain(r.animal.breed); // Gir
    expect(t).toContain(`Age: ${r.animal.ageYears}y ${r.animal.ageMonths}m`);
    expect(t).toContain(`Gender: ${r.animal.gender}`);
    expect(t).toContain(`Vaccination Stage: ${r.animal.vaccination}`);
    expect(t).toContain('Fever observed');
    for (const s of [...SAMPLES.FMD.clinical, ...SAMPLES.FMD.environmental]) expect(t).toContain(s);
    for (const b of r.barcodes) expect(t).toContain(b);
    expect(t).toContain('Replicate included');
    expect(t).toContain(r.comment);
  });

  // F55: the visit's site has coordinates on the server (12.946155,
  // 77.550384), but the review shows "Site Coordinates ...".
  it('KNOWN BUG F55: Review shows the SITE coordinates (not "...")', async () => {
    const t = need('FMD').text;
    const coords = (sectionOf(t, 'Site Coordinates', 'Site Address') ?? '').trim();
    console.log(`[F55] Site Coordinates shown: ${JSON.stringify(coords)}`);
    expect(coords).toMatch(/12\.94\d*,\s*77\.55\d*/);
  });

  // F47 (livestock part): "Total Animals at Site" is asked but never shown.
  it('KNOWN BUG F47: FMD review shows "Total Animals at Site"', async () => {
    const t = need('FMD').text;
    const shownTotal = new RegExp(`\\b${LIVESTOCK_ANSWERS.totalAnimals}\\b`).test(t);
    console.log(`[F47] Total Animals (${LIVESTOCK_ANSWERS.totalAnimals}) on the review: ${shownTotal}`);
    expect(shownTotal).toBe(true);
  });
});
