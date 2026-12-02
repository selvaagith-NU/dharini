import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { resetApp } from '../support/app.js';
import { byDesc, waitUntilOnline } from '../support/ui.js';
import { waitForSampleOnServer } from '../support/api.js';
import { createSite, uniqueName } from '../support/fixtures.js';

// Visit + sample collection for an AI (poultry) site, as a collector who is
// assigned to the site. Every barcode is unique per run (prefix + run id).
const COLLECTOR = 'e2e-collector2@example.com';
// Its own AI / Poultry Farm site, made in before() - this spec does not
// depend on sites left behind by other tests.
let SITE;
const run = () => Date.now().toString(36).toUpperCase();

describe('Visit - AI site (clinical + environmental)', () => {
  before(async () => {
    SITE = (await createSite({ name: uniqueName('AI visit'), disease: 'AI' })).name;
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
  });

  beforeEach(async () => {
    await HomePage.homeTab.click();
    await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 20000 });
    await waitUntilOnline();
  });

  afterEach(async () => {
    // Back to Home whatever happened (app back arrow / system back / restart).
    for (let i = 0; i < 6; i++) {
      if (await HomePage.addVisitButton.isDisplayed().catch(() => false)) return;
      if (await byDesc('Back to Home').isExisting().catch(() => false)) {
        await byDesc('Back to Home').click();
      } else {
        await driver.back();
      }
      await browser.pause(800);
    }
    if (!(await HomePage.addVisitButton.isDisplayed().catch(() => false))) {
      await resetApp();
      await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: 'E2E-001' });
    }
  });

  it('full visit: Both -> 1 clinical (bird) + 1 environmental -> submit; both samples on the server', async () => {
    const id = run();
    const clinicalBarcode = `BC${id}`;
    const envBarcode = `BE${id}`;

    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(SITE);
    await VisitFlow.tickDisease('AI - Avian Influenza');
    await VisitFlow.proceed();
    await VisitFlow.passGuidelines();
    await VisitFlow.chooseCollection('Both', 'Clinical samples');

    await VisitFlow.fillAnimal({ idLabel: 'Bird ID', id: `BIRD-${id}`, ageYears: 1, ageMonths: 2, breed: 'Broiler' });
    await VisitFlow.continueToSamples();
    await VisitFlow.addSamples('Blood', 1);
    expect(await VisitFlow.totalSelected()).toBe(1);
    await VisitFlow.proceed();
    await VisitFlow.generateBarcodes([clinicalBarcode]);
    await VisitFlow.saveAndContinue();
    await expect(VisitFlow.addAnotherAnimalButton).toBeDisplayed();

    await VisitFlow.continueToEnvironmental();
    await VisitFlow.addSamples('Air', 1);
    await VisitFlow.proceed();
    await VisitFlow.generateBarcodes([envBarcode]);
    await VisitFlow.saveAndContinue();

    await VisitFlow.reviewVisit();
    await VisitFlow.submit();
    await expect(VisitFlow.submittedCount(2)).toBeExisting();
    await expect(byDesc('Deliver Samples to Lab')).toBeExisting();

    // The server must have both samples, in a COMPLETED visit.
    const blood = await waitForSampleOnServer({ email: COLLECTOR, projectCode: 'E2E-001', barcode: clinicalBarcode });
    const air = await waitForSampleOnServer({ email: COLLECTOR, projectCode: 'E2E-001', barcode: envBarcode });
    expect(blood.sampleType?.name).toBe('Blood');
    expect(air.sampleType?.name).toBe('Air');
    expect(blood.visit?.visitStatus).toBe('completed');
    expect(blood.animalMetadataId).toBeTruthy(); // clinical sample is linked to the bird
    expect(air.animalMetadataId ?? null).toBeNull(); // environmental is not
  });

  it('Add Visit Details: Proceed without a disease shows "Select at least one disease"', async () => {
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(SITE);
    await VisitFlow.proceed();
    await expect(byDesc('Select at least one disease')).toBeExisting({ wait: 5000 });
    await expect(byDesc('Add Visit Details')).toBeDisplayed();
  });

  it('Sample selection: Proceed stays disabled while 0 samples are selected', async () => {
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(SITE);
    await VisitFlow.tickDisease('AI - Avian Influenza');
    await VisitFlow.proceed();
    await VisitFlow.passGuidelines();
    await VisitFlow.chooseCollection('Clinical samples');
    await VisitFlow.continueToSamples();
    expect(await VisitFlow.totalSelected()).toBe(0);
    expect(await VisitFlow.proceedButton.getAttribute('clickable')).toBe('false');
  });

  it('"What are you collecting?": Proceed is disabled until a choice is made, and for Both until a start is chosen', async () => {
    await VisitFlow.openAddVisit();
    await VisitFlow.chooseExistingSite(SITE);
    await VisitFlow.tickDisease('AI - Avian Influenza');
    await VisitFlow.proceed();
    await VisitFlow.passGuidelines();
    await byDesc('What are you collecting?').waitForExist({ timeout: 15000 });
    expect(await VisitFlow.proceedButton.getAttribute('clickable')).toBe('false');
    await byDesc('Both').click();
    await browser.pause(600);
    await expect(byDesc('What do you want to start with?')).toBeExisting();
    expect(await VisitFlow.proceedButton.getAttribute('clickable')).toBe('false');
  });
});
