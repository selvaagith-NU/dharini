import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { findSite } from '../support/api.js';
import { createSite, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, DISEASE_LABEL, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { reopenApp } from '../flows/offline.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import HomePage from '../pageobjects/home.page.js';
import SitesPage from '../pageobjects/sites.page.js';
import CreateSitePage from '../pageobjects/create-site.page.js';
import { closeKeyboard, screenTextNow } from '../support/ui.js';

// FORM VALIDATION gaps found by exploration on 26 Nov (F48, F49, F50) -
// turned into checks 1 Dec. Each KNOWN BUG test asserts the CORRECT behaviour
// and stays red until the app is fixed; each has a CONTROL that proves the
// check itself can see a refusal (so a green result later is believable).
//
//   control  Add Visit Details, no disease ticked -> Proceed is refused
//   F48      AI ticked, every AI question empty -> Proceed must be refused
//   F49      FMD ticked, Herd Size empty, Total Animals 0 -> must be refused
//   F50      Create Site with an 8-digit pincode -> must be refused
//            (server side, with boundary values: test/api/validation.api.mjs)
const GUIDELINES = 'android=new UiSelector().descriptionStartsWith("Guidelines for Sample Collection")';

// Tap Proceed on Add Visit Details; true = the app moved on to Guidelines
async function proceedAccepted(tag) {
  await VisitFlow.proceed();
  await browser.pause(2500);
  const moved = await $(GUIDELINES).isExisting();
  const text = moved ? '' : await screenTextNow().catch(() => '');
  await browser.saveScreenshot(`./screenshots/${tag}.png`);
  const msg = text.split('\n').filter((l) => /required|please|select|enter|must|least/i.test(l)).join(' | ');
  console.log(`[${tag}] Proceed ${moved ? 'ACCEPTED (Guidelines shown)' : `refused${msg ? ` - "${msg}"` : ''}`}`);
  return moved;
}

async function openVisitDetails(site) {
  await reopenApp();
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
}

describe('Form validation - required answers and pincode format', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(async () => { await readyOnHome(); });
  afterEach(async () => { await recoverToHome(); });

  it('control: Add Visit Details with NO disease ticked -> Proceed is refused', async () => {
    const site = await createSite({ name: uniqueName('Validation control') });
    await openVisitDetails(site);
    expect(await proceedAccepted('val-control-no-disease')).toBe(false);
  });

  it('KNOWN BUG F48: AI ticked but every AI question left empty -> Proceed is refused', async () => {
    const site = await createSite({ name: uniqueName('AI empty answers') });
    await openVisitDetails(site);
    await VisitFlow.tickDisease(DISEASE_LABEL.AI);
    expect(await proceedAccepted('val-f48-ai-empty')).toBe(false);
  });

  it('KNOWN BUG F49: FMD ticked, Herd Size empty and Total Animals 0 -> Proceed is refused', async () => {
    const site = await createSite({ name: uniqueName('FMD no herd'), disease: 'FMD' });
    await openVisitDetails(site);
    await VisitFlow.tickDisease(DISEASE_LABEL.FMD);
    await VisitFlow.fillLivestockQuestions({ species: 'Cattle', totalAnimals: 0 }); // herd size left empty
    expect(await proceedAccepted('val-f49-fmd-no-herd')).toBe(false);
  });

  it('KNOWN BUG F50: Create Site with an 8-digit pincode (56000123) is refused', async () => {
    const name = uniqueName('PIN 8 digits');
    await HomePage.sitesTab.click();
    await expect(SitesPage.heading).toBeDisplayed({ wait: 20000 });
    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
    await CreateSitePage.fillRequired({ name, pincode: '56000123', collectors: ['E2E CollectorTwo'] });
    await closeKeyboard();
    await CreateSitePage.submit();
    await browser.pause(6000);
    await browser.saveScreenshot('./screenshots/val-f50-pincode-8-digits.png');
    const saved = await findSite({ email: COLLECTOR, projectCode: PROJECT, name });
    console.log(`[val-f50] site with pincode 56000123: ${saved ? `CREATED on the server (pinCode ${saved.pinCode})` : 'not created'}`);
    expect(saved).toBeUndefined();
  });
});
