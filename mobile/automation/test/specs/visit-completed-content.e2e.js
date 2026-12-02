import VisitFlow from '../pageobjects/visit-flow.page.js';
import HomePage from '../pageobjects/home.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { byDesc, readWholeScreen, scrollIntoView, sectionOf } from '../support/ui.js';
import { createSite, uniqueName, waitForVisit, profileOf, EMULATOR_GPS } from '../support/fixtures.js';
import {
  COLLECTOR, PROJECT, SAMPLES, runId, animalData, fillAnimal, collectBatch,
  startVisitViaAddVisit, reviewAndSubmit, recoverToHome, tap,
} from '../flows/visit.flow.js';
import { selectVisitsTab } from '../flows/visits-tab.flow.js';

// Visits → Completed → tap a card ("Visit Details"): does it SHOW what was
// collected? Added 2026-11-30 (screens driven through but never checked).
// One AI visit (Both, clinical first: 1 bird + Blood + Cloacal Swab, Air +
// Feed, a replicate, sample comments, a visit comment), then the completed
// page is read top to bottom once and each test checks one part.
let r;

describe('Completed visit page - shows what was collected', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });

    const run = runId();
    const comment = `completed check ${run}`;
    const site = await createSite({ name: uniqueName('Completed AI'), disease: 'AI' });
    await startVisitViaAddVisit({ site, disease: 'AI', collection: 'Both', startWith: 'Clinical samples', comment });
    await fillAnimal(animalData('AI', `TAG-${run}`));
    await VisitFlow.continueToSamples();
    const clinical = await collectBatch(SAMPLES.AI.clinical, `C${run}`);
    await tap('Continue to', { startsWith: true });
    await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
    const env = await collectBatch(SAMPLES.AI.environmental, `E${run}`);
    await reviewAndSubmit();
    const visit = await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    console.log(`[completed] server: round ${visit.round}, suspectedPositives=${JSON.stringify(visit.suspectedPositives ?? null)}`);
    await recoverToHome();

    await HomePage.visitsTab.click();
    await byDesc('Your Visits').waitForExist({ timeout: 15000 });
    await selectVisitsTab('Completed');
    const card = await scrollIntoView(
      async () => (await $$(`android=new UiSelector().descriptionContains("${site.name}")`))[0] ?? $('~__none__'),
      { label: `completed card "${site.name}"`, maxSwipes: 20 }
    );
    await card.click();
    await byDesc('Visit Details').waitForExist({ timeout: 15000 });
    await browser.saveScreenshot('./screenshots/completed-visit-top.png');
    const text = await readWholeScreen();
    console.log(`[completed] ----\n${text}\n---- end`);
    const all = [...clinical.barcodes, ...env.barcodes];
    r = {
      site, visit, comment, text,
      originals: all.filter((b) => !b.endsWith('R')),
      replicate: all.find((b) => b.endsWith('R')),
      me: await profileOf(COLLECTOR),
    };
  });
  after(recoverToHome);

  // F2 (also on this page): the raw value "poultry_farm" is shown.
  it('KNOWN BUG F2: site name and the farm type as words ("Poultry Farm", not "poultry_farm")', async () => {
    expect(r.text).toContain(r.site.name);
    const line = r.text.split('\n').find((l) => l.includes('SITE CODE')) ?? '';
    console.log(`[completed] farm type line: ${JSON.stringify(line)}`);
    expect(line).toMatch(/Poultry Farm/i);
    expect(line).not.toContain('poultry_farm');
  });

  it('every sample type with its barcode, and the sample comment', async () => {
    const samples = sectionOf(r.text, 'Sample Details', 'Photos & Comments') ?? '';
    for (const s of [...SAMPLES.AI.clinical, ...SAMPLES.AI.environmental]) expect(samples).toContain(s);
    for (const b of r.originals) expect(samples).toContain(b);
    expect(samples).toContain('auto: first sample');
  });

  // F54: replicate count is hard-coded to 0 (TODO in visit_details.dart) and
  // the replicate is listed as one more sample.
  it('KNOWN BUG F54: the replicate is shown as "1 REPLICATE" on its sample - not as an extra sample with "0 REPLICATES"', async () => {
    const samples = sectionOf(r.text, 'Sample Details', 'Photos & Comments') ?? '';
    const counts = [...samples.matchAll(/(\d+) REPLICATES?/g)].map((m) => Number(m[1]));
    console.log(`[completed] replicate counts shown: ${JSON.stringify(counts)}; replicate ${r.replicate} listed as its own sample: ${samples.includes(r.replicate)}`);
    expect(counts).toContain(1);
  });

  it('Surveillance Details shows the disease and the suspected positives (same as the server)', async () => {
    const surv = sectionOf(r.text, 'Surveillance Details', 'Sample Details') ?? '';
    console.log(`[completed] Surveillance Details: ${JSON.stringify(surv.trim())}`);
    const server = r.visit.suspectedPositives ?? [];
    if (server.length === 0) {
      expect(surv).toContain('No surveillance details available');
    } else {
      expect(surv).not.toContain('No surveillance details available');
      for (const p of server) if (p.disease?.name) expect(surv).toContain(p.disease.name);
    }
  });

  it('the visit comment and "Visited by" (full name + e-mail)', async () => {
    expect(sectionOf(r.text, "COLLECTOR'S COMMENT", 'Visited by') ?? '').toContain(r.comment);
    const by = sectionOf(r.text, 'Visited by') ?? '';
    expect(by).toContain(`${r.me.firstName} ${r.me.lastName}`);
    expect(by).toContain(COLLECTOR);
  });
});
