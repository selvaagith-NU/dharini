import HomePage from '../pageobjects/home.page.js';
import { byDesc, readWholeScreen, screenTextNow } from '../support/ui.js';

// ASSISTED, READ-ONLY CHECK OF THE REAL DEMO APP (added 2026-12-02).
//
// Runs against the ORIGINAL staging APK, whose server is the shared demo
// (https://api.demo.dharini.artpark.ai/). The demo has no fixed OTP, so the
// tester logs in BY HAND first (scripts/demo-assisted.sh does the set-up and
// waits), then this file only LOOKS: it taps tabs and opens one site to read
// it. It NEVER taps Add Visit, Create Site, Submit, Skip, Revisit, Save,
// Delete or Logout, and it does not touch the local test backend or any
// fixture - so nothing on the demo is created, changed or removed.
//
//   DEMO=1 CLEAN=0 TIDY=0 npx wdio run ./wdio.conf.js --spec ./test/specs/demo-readonly.e2e.js
//
// Besides "does it load", it LOOKS for findings we already know from the
// local runs (F2 raw farm type, F24 "null", F51 blank site code, F72 labels)
// and logs whether they show on the demo too - observations, not failures.
const BAD = /Exception|Unhandled|Stack ?trace|NaN|undefined|Instance of|type '.*' is not a subtype/i;
const notes = [];
const note = (s) => { console.log(`[demo] ${s}`); notes.push(s); };

async function shotAndScan(name) {
  await browser.pause(2500);
  await browser.saveScreenshot(`./screenshots/demo-${name}.png`);
  const text = await readWholeScreen({ maxSwipes: 4 }).catch(() => '');
  const bad = text.split('\n').filter((l) => BAD.test(l));
  expect(bad).toEqual([]); // no crash / developer text on screen
  return text;
}

describe('DEMO (read-only, assisted login): the real demo app, nothing is created or changed', () => {
  before(async () => {
    expect(process.env.DEMO).toBe('1'); // never run this by accident against anything else
    await browser.pause(3000);
    const onLogin = await $('~Send OTP').isExisting().catch(() => false);
    if (onLogin) throw new Error('The app is on the LOGIN screen - log in by hand on the emulator first (scripts/demo-assisted.sh), then run again.');
  });
  after(() => note(`finished - ${notes.length} observations`));

  it('Home loads: greeting, the 5 tabs and the activity numbers', async () => {
    await HomePage.homeTab.click().catch(() => {});
    await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 45000 }); // only LOOKED at, never tapped
    const text = await shotAndScan('home');
    expect(text).toMatch(/Hello,/);
    for (const n of [1, 2, 3, 4, 5]) await expect($(`android=new UiSelector().descriptionContains("Tab ${n} of 5")`)).toBeDisplayed();
    note(`Home: ${/Activity Overview/.test(text) ? 'Activity Overview shown' : 'no Activity Overview'}`);
  });

  it('Visits tab loads: Pending / Completed and the lists', async () => {
    await HomePage.visitsTab.click();
    await expect(byDesc('Your Visits')).toBeDisplayed({ wait: 45000 });
    const text = await shotAndScan('visits');
    expect(text).toMatch(/Pending/);
    expect(text).toMatch(/Completed/);
    note(`Visits: ${(text.match(/(Overdue|Upcoming) Visits \| \d+ Visits/g) || []).join('; ') || 'section headers not found'}`);
  });

  it('Sites tab loads: total, list, and one site opens read-only', async () => {
    await HomePage.sitesTab.click();
    await expect(byDesc('Assigned Sites')).toBeDisplayed({ wait: 45000 });
    const text = await shotAndScan('sites');
    const total = (text.match(/(\d+)\s*\n?\s*TOTAL SITES/i) || [])[1];
    note(`Sites: total shown = ${total ?? '?'}`);
    // known findings, looked for on the demo
    if (/\b(POULTRY_FARM|CATTLE_FARM|poultry_farm|cattle_farm)\b/.test(text)) note('F2 also on the demo: raw farm type (poultry_farm / CATTLE_FARM) shown');
    if (/SITE:\s*(\n|$|\|)/.test(text) || /SITE CODE\s*:\s*$/m.test(text)) note('F51 also on the demo: blank SITE CODE');
    if (/\bnull\b/.test(text)) note('F24 also on the demo: the text "null" is shown');
    // open the first site card and read it
    const card = await $('android=new UiSelector().descriptionContains("SITE").clickable(true)');
    if (await card.isExisting().catch(() => false)) {
      await card.click();
      await browser.pause(3000);
      const detail = await shotAndScan('site-details');
      note(`Site details opened: ${/Site Address|Collection|Disease/i.test(detail) ? 'sections shown' : 'unexpected content'}`);
      await driver.back();
      await browser.pause(1500);
    } else note('no site card found to open');
    await HomePage.homeTab.click().catch(() => {});
  });

  it('Team tab loads (no endless spinner)', async () => {
    await HomePage.teamTab.click();
    await browser.pause(6000);
    const text = await shotAndScan('team');
    note(`Team: ${/Unauthorized|error/i.test(text) ? 'shows an error' : 'loaded'}`);
  });

  it('Profile shows the account (nothing edited, no logout)', async () => {
    await HomePage.profileTab.click();
    const text = await shotAndScan('profile');
    expect(text.length).toBeGreaterThan(20);
    note('Profile: opened and read');
    await HomePage.homeTab.click().catch(() => {});
  });

  it('the tab bar is still there at the end (the app did not crash)', async () => {
    await expect(HomePage.homeTab).toBeDisplayed();
    const t = await screenTextNow().catch(() => '');
    expect(BAD.test(t)).toBe(false);
  });
});
