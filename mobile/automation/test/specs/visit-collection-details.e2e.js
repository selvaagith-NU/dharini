import { execFileSync } from 'node:child_process';
import { normalScreen } from '../support/device-health.mjs';
import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';
import { byDesc } from '../support/ui.js';
import { createSite, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, recoverToHome, readyOnHome } from '../flows/visit.flow.js';
import { openUpcomingCard } from '../flows/visits-tab.flow.js';

// Collection Details (Pending → a visit card): what it SHOWS about the site.
// Added 2026-11-30 after QA saw an empty "Disease" section on a real phone.
//
//  - name, farm type (with sub-type in brackets only when there is one),
//    address, and the site's disease
//  - the disease must be fully VISIBLE: not under the pinned "Start Visit"
//    button (F44 - on shorter phones it is hidden completely)
const DISEASE_NAME = { AI: 'Avian Influenza', FMD: 'Foot & Mouth Disease' };

// Switch the emulator to a typical phone screen (720x1600, density 320) and
// back. Uses the emulator's own screen override - nothing in the app changes.
function phoneScreen(on) {
  const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
  const adb = (...a) => execFileSync('adb', ['-s', serial, 'shell', 'wm', ...a]);
  if (on) { adb('size', '720x1600'); adb('density', '320'); }
  else normalScreen((...a) => execFileSync('adb', ['-s', serial, 'shell', ...a])); // back to the run's normal screen (CI: 720x1600)
}

async function dismissResume() {
  if (await byDesc('Start Fresh').isExisting().catch(() => false)) await byDesc('Start Fresh').click();
}

describe('Collection Details - site information', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  beforeEach(readyOnHome);
  afterEach(recoverToHome);

  it('shows the site name, farm type with sub-type "(Broiler)", the address and the disease (AI site)', async () => {
    const site = await createSite({ name: uniqueName('CD AI'), disease: 'AI' });
    await openUpcomingCard(site.name);
    await dismissResume();
    await expect(byDesc(site.name)).toBeExisting();
    await expect($('android=new UiSelector().descriptionStartsWith("Poultry Farm (Broiler)")')).toBeExisting();
    await expect(byDesc('MG Road, Bengaluru')).toBeExisting();
    await expect(byDesc(DISEASE_NAME.AI)).toBeExisting();
  });

  it('farm type WITHOUT a sub-type has no empty brackets "()" (F45)', async () => {
    const site = await createSite({ name: uniqueName('CD FMD'), disease: 'FMD' });
    await openUpcomingCard(site.name);
    await dismissResume();
    const line = await $('android=new UiSelector().descriptionContains("SITE CODE")');
    const text = await line.getAttribute('content-desc');
    console.log(`[cd] farm type line: "${text}"`);
    expect(text).not.toContain('()');
  });

  // F44: the disease sits under the pinned "Start Visit" button and the page
  // does not scroll; on shorter phones it is completely hidden.
  // Runs on a typical phone screen (720x1600, density 320 - like the QA
  // phone), set on the emulator for this test only and always put back.
  it('KNOWN BUG F44: the disease is fully visible - not hidden behind the "Start Visit" button', async () => {
    // A real-looking site: a long, multi-line address and a contact person
    // (like the QA phone screenshot) - this pushes the disease down.
    const site = await createSite({
      name: uniqueName('CD visible'),
      disease: 'FMD',
      address: 'AECS Layout, Priyadarshini Ward, Bengaluru East City Corporation, Bengaluru, Bangalore East, Bengaluru Urban, Karnataka, 560037, India',
      siteOwnerName: 'Ravi Kumar',
    });
    phoneScreen(true);
    try {
      await browser.pause(2500);
      await openUpcomingCard(site.name);
      await dismissResume();
      const { height } = await driver.getWindowSize();
      // try to scroll it into view first, as a user would
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.45), direction: 'down', percent: 1 });
      await browser.pause(700);
      await browser.saveScreenshot('./screenshots/collection-details-disease.png');
      const disease = await byDesc(DISEASE_NAME.FMD);
      const shown = await disease.isExisting();
      console.log(`[F44] screen ${JSON.stringify(await driver.getWindowSize())}; disease on screen: ${shown}`);
      if (!shown) throw new Error(`F44: "${DISEASE_NAME.FMD}" is not on the Collection Details screen at all - the page does not scroll to it (see screenshots/collection-details-disease.png)`);
      const d = { ...(await disease.getLocation()), ...(await disease.getSize()) };
      const b = await byDesc('Start Visit').getLocation();
      console.log(`[F44] disease text bottom y=${d.y + d.height}, Start Visit top y=${b.y}`);
      expect(d.y + d.height).toBeLessThanOrEqual(b.y);
    } finally {
      phoneScreen(false);
      await browser.pause(2500);
    }
  });
});
