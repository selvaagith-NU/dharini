// EXPLORER (not a test): Round 2 -> pick the EXISTING animal (from round 1)
// -> Blood; then "Add Another Animal" -> pick the SAME animal again -> Blood
// again. Records what every screen shows, the Review, the Completed visit
// page, and what the server saved. Asked by QA 30 Nov to repeat in the demo
// app and compare with the website.
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-same-animal-twice.explore.js
import fs from 'node:fs';
import VisitFlow from '../test/pageobjects/visit-flow.page.js';
import HomePage from '../test/pageobjects/home.page.js';
import { loginAs } from '../test/flows/login.flow.js';
import { resetApp } from '../test/support/app.js';
import { byDesc, readWholeScreen, scrollIntoView, typeInto, inputByHint } from '../test/support/ui.js';
import { waitForSampleOnServer } from '../test/support/api.js';
import { createSite, siteVisits, siteAnimals, uniqueName, EMULATOR_GPS } from '../test/support/fixtures.js';
import {
  COLLECTOR, PROJECT, runId, animalData, fillAnimal, collectBatch, startVisitViaAddVisit,
  reviewAndSubmit, tickAllVisitors, recoverToHome, readyOnHome,
} from '../test/flows/visit.flow.js';
import { selectVisitsTab } from '../test/flows/visits-tab.flow.js';

const OUT = './explore-output/same-animal-twice';
const log = [];
const note = (s) => { console.log(`[same-animal] ${s}`); log.push(s); };
let shot = 0;
async function snap(label) {
  const file = `${OUT}/${String(++shot).padStart(2, '0')}-${label}.png`;
  await browser.saveScreenshot(file);
  note(`screenshot ${file}`);
}
async function screenText(label) {
  const t = await readWholeScreen();
  note(`---- ${label} (screen text) ----\n${t}\n---- end ${label}`);
  return t;
}
const oneBlood = (prefix) => collectBatch(['Blood'], prefix, { replicate: false });

describe('EXPLORE: same animal twice in one round-2 visit', () => {
  it('records every step', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await readyOnHome();

    const run = runId();
    const site = await createSite({ name: uniqueName('Same animal'), disease: 'FMD', interval: 1 });
    const cow = animalData('FMD', `SAME-${run}`);
    note(`site "${site.name}", animal tag ${cow.id}`);

    // ---------------- Round 1: the cow + Blood
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 1 ${run}` });
    await fillAnimal(cow);
    await VisitFlow.continueToSamples();
    const r1 = await oneBlood(`S1${run}`);
    await reviewAndSubmit();
    await browser.waitUntil(async () => (await siteVisits(site)).some((v) => v.isCompleted), { timeout: 30000 });
    note(`round 1 done, barcode ${r1.barcodes.join(', ')}`);
    await recoverToHome();
    await readyOnHome();

    // ---------------- Round 2: existing cow + Blood
    await startVisitViaAddVisit({ site, disease: 'FMD', collection: 'Clinical samples', comment: `round 2 same animal twice ${run}` });
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    note(`round 2, first animal - "Choose Animal ID" offers: ${JSON.stringify(await VisitFlow.existingAnimalOptions())}`);
    await VisitFlow.pickExistingAnimal(cow.id);
    await snap('r2-first-pick-existing-cow');
    await VisitFlow.useSelectedAnimal();
    const a = await oneBlood(`S2A${run}`);
    note(`round 2 first Blood: ${a.barcodes.join(', ')}`);
    await snap('r2-after-first-blood');

    // ---------------- Add Another Animal -> the SAME cow again
    await VisitFlow.addAnotherAnimalButton.click();
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    await snap('r2-add-another-animal-form');
    const offered2 = await VisitFlow.existingAnimalOptions().catch((e) => `error: ${e.message}`);
    note(`round 2, SECOND animal - "Choose Animal ID" offers: ${JSON.stringify(offered2)}`);
    let how;
    try {
      await VisitFlow.pickExistingAnimal(cow.id);
      await snap('r2-second-pick-same-cow');
      note(`summary after picking the same cow again: ${JSON.stringify(await VisitFlow.selectedAnimalSummary().catch(() => null))}`);
      await VisitFlow.useSelectedAnimal();
      how = 'picked from "Choose Animal ID"';
    } catch (e) {
      note(`could NOT pick the same cow from the list (${e.message}) - typing the same tag as a new animal instead`);
      await snap('r2-same-cow-not-offered');
      await recoverFormForTyping();
      await fillAnimal(cow);
      await snap('r2-same-tag-typed');
      await VisitFlow.continueToSamples();
      how = 'typed the same tag by hand';
    }
    // any message / warning the app shows at this point
    note(`after choosing the same cow (${how}) the screen shows:\n${await screenText('after-same-cow')}`);
    let b;
    try {
      b = await oneBlood(`S2B${run}`);
      note(`round 2 second Blood (same cow): ${b.barcodes.join(', ')}`);
    } catch (e) {
      note(`second Blood for the same cow FAILED: ${e.message}`);
      await snap('r2-second-blood-failed');
    }
    await snap('r2-after-second-blood');

    // ---------------- Review
    await VisitFlow.reviewVisit();
    await browser.waitUntil(async () => !(await $('android=new UiSelector().descriptionContains("Fetching Location")').isExisting().catch(() => true)), { timeout: 90000, interval: 3000 }).catch(() => {});
    await snap('r2-review-top');
    await screenText('review');
    await tickAllVisitors();
    await VisitFlow.submit();
    await byDesc('Deliver Samples to Lab').waitForExist({ timeout: 30000 }).then(() => note('submitted OK'), () => note('submit: "Deliver Samples to Lab" not seen'));
    await snap('r2-after-submit');

    // ---------------- Server
    await browser.waitUntil(async () => (await siteVisits(site)).filter((v) => v.isCompleted).length >= 2, { timeout: 30000 }).catch(() => note('round 2 NOT completed on the server within 30 s'));
    const visits = await siteVisits(site);
    note(`server visits: ${visits.map((v) => `R${v.round} ${v.isCompleted ? 'DONE' : v.visitStatus} samples=${v.samples?.length ?? v.totalSamples}`).join(' | ')}`);
    const animals = await siteAnimals(site);
    note(`server animals at the site: ${animals.length} -> ${JSON.stringify(animals.map((x) => ({ id: x.id, tag: x.animalTagId, breed: x.breed, visitId: x.visitId })))}`);
    for (const code of [...r1.barcodes, ...a.barcodes, ...(b?.barcodes ?? [])]) {
      const s = await waitForSampleOnServer({ email: COLLECTOR, projectCode: PROJECT, barcode: code }).catch(() => null);
      note(`sample ${code}: ${s ? `type=${s.sampleType?.name} animalMetadataId=${s.animalMetadataId} visit=${s.visit?.id ?? s.visitId}` : 'NOT on the server'}`);
    }

    // ---------------- Completed visit page
    await recoverToHome();
    await HomePage.visitsTab.click();
    await byDesc('Your Visits').waitForExist({ timeout: 15000 });
    await selectVisitsTab('Completed');
    const card = await scrollIntoView(
      async () => (await $$(`android=new UiSelector().descriptionContains("${site.name}")`))[0] ?? $('~__none__'),
      { label: 'completed card', maxSwipes: 20 }
    ).catch(() => null);
    if (card) {
      await snap('completed-list-card');
      await card.click();
      await byDesc('Visit Details').waitForExist({ timeout: 15000 }).catch(() => {});
      await snap('completed-visit-page');
      await screenText('completed-visit-page');
    } else note('completed card not found');

    fs.writeFileSync(`${OUT}/summary.txt`, log.join('\n'));
    note(`written ${OUT}/summary.txt`);
  });
});

// If the same cow is not offered, make sure the form is in "type a new
// animal" mode (the tag box is empty and editable).
async function recoverFormForTyping() {
  const box = await inputByHint('Animal Tag ID').isExisting().catch(() => false);
  if (!box) await browser.pause(500);
}
