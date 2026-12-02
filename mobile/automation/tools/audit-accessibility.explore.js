// ACCESSIBILITY AUDIT (explorer - records, does not judge; findings are
// verified from its report and screenshots before they become bugs).
//   npx wdio run ./wdio.conf.js --spec ./tools/audit-accessibility.explore.js
// Added 2026-12-01 (TEST-STRATEGY §4.3 "Accessibility").
//
// For every main screen, from the app's accessibility tree (what TalkBack
// reads):
//  A1 tappable controls with NO label (TalkBack says only "button")
//  A2 touch targets smaller than 48 x 48 dp (Android / Material minimum;
//     WCAG 2.5.8 asks at least 24 x 24)
//  A3 text fields with no label or hint
// and at large font sizes (Android "Font size" 1.3 = largest normal setting,
// 2.0 = largest accessibility setting): are the main action buttons still on
// the screen and reachable.
// Output: explore-output/a11y/report.md + one screenshot per screen.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loginAs } from '../test/flows/login.flow.js';
import { resetApp, APP_ID } from '../test/support/app.js';
import { createSite, uniqueName, EMULATOR_GPS } from '../test/support/fixtures.js';
import { COLLECTOR, PROJECT, DISEASE_LABEL, passProjectPickerIfShown, recoverToHome, readyOnHome } from '../test/flows/visit.flow.js';
import { reopenApp } from '../test/flows/offline.flow.js';
import VisitFlow from '../test/pageobjects/visit-flow.page.js';
import HomePage from '../test/pageobjects/home.page.js';
import SitesPage from '../test/pageobjects/sites.page.js';
import CreateSitePage from '../test/pageobjects/create-site.page.js';
import { byDesc, closeKeyboard } from '../test/support/ui.js';

const OUT = './explore-output/a11y';
const adb = (...a) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL || 'emulator-5554', ...a], { encoding: 'utf8' });
const DENSITY = Number((adb('shell', 'wm', 'density').match(/(\d+)\s*$/m) || [])[1] || 420);
const MIN_PX = Math.round((48 * DENSITY) / 160); // 48 dp in pixels
const report = [];
const totals = { screens: 0, unlabelled: 0, small: 0, fieldsNoLabel: 0 };

const decode = (s) => s.replace(/&#10;/g, ' / ').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attr = (node, name) => (node.match(new RegExp(` ${name}="([^"]*)"`)) || [])[1] ?? '';

async function audit(screen) {
  await browser.pause(1500);
  const src = await driver.getPageSource();
  const { width: W, height: H } = await driver.getWindowSize();
  const nodes = [...src.matchAll(/<[\w.]+ [^>]*>/g)].map((m) => m[0]);
  const unlabelled = [];
  const small = [];
  const fields = [];
  for (const n of nodes) {
    const b = (attr(n, 'bounds').match(/\d+/g) || []).map(Number);
    if (b.length < 4) continue;
    const [x1, y1, x2, y2] = b;
    const w = x2 - x1;
    const h = y2 - y1;
    if (w <= 0 || h <= 0 || x2 <= 0 || y1 >= H || x1 >= W) continue; // off screen
    const label = decode(attr(n, 'content-desc') || attr(n, 'text')).trim();
    const cls = (n.match(/^<([\w.]+)/) || [])[1]?.split('.').pop();
    const where = `at (${x1},${y1}) ${w}x${h}px`;
    if (attr(n, 'clickable') === 'true') {
      if (!label) unlabelled.push(`${cls} ${where}`);
      if (w < MIN_PX || h < MIN_PX) small.push(`"${label.slice(0, 40) || '(no label)'}" ${cls} ${where} = ${Math.round((w * 160) / DENSITY)}x${Math.round((h * 160) / DENSITY)} dp`);
    }
    if (cls === 'EditText' && !label && !attr(n, 'hint')) fields.push(`EditText ${where}`);
  }
  const shot = `${OUT}/${String(++totals.screens).padStart(2, '0')}-${screen.replace(/\W+/g, '-')}.png`;
  await browser.saveScreenshot(shot);
  totals.unlabelled += unlabelled.length;
  totals.small += small.length;
  totals.fieldsNoLabel += fields.length;
  report.push(`## ${screen}\nscreenshot: ${shot}\n- A1 tappable, no label: ${unlabelled.length}${unlabelled.map((x) => `\n  - ${x}`).join('')}\n- A2 smaller than 48 dp: ${small.length}${small.map((x) => `\n  - ${x}`).join('')}\n- A3 text field, no label/hint: ${fields.length}${fields.map((x) => `\n  - ${x}`).join('')}\n`);
  console.log(`[a11y] ${screen}: ${unlabelled.length} unlabelled, ${small.length} small, ${fields.length} unlabelled fields`);
}

// big fonts: are these buttons still present on screen (scrolling allowed)
async function bigFontCheck(scale, site) {
  adb('shell', 'settings', 'put', 'system', 'font_scale', String(scale));
  await reopenApp();
  const lines = [];
  const addVisit = await HomePage.addVisitButton.isDisplayed().catch(() => false);
  await browser.saveScreenshot(`${OUT}/font-${scale}-home.png`);
  lines.push(`Home: "Add Visit" visible = ${addVisit}`);
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await VisitFlow.tickDisease(DISEASE_LABEL.AI);
  await closeKeyboard();
  const proceed = await byDesc('Proceed').isDisplayed().catch(() => false);
  await browser.saveScreenshot(`${OUT}/font-${scale}-visit-details.png`);
  lines.push(`Add Visit Details: "Proceed" visible = ${proceed}`);
  report.push(`## Font size ${scale}\n${lines.map((l) => `- ${l}`).join('\n')}\nscreenshots: ${OUT}/font-${scale}-*.png\n`);
  console.log(`[a11y] font ${scale}: ${lines.join('; ')}`);
  await recoverToHome();
}

describe('EXPLORE accessibility of the main screens', () => {
  before(() => fs.mkdirSync(OUT, { recursive: true }));
  after(() => {
    try { adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0'); } catch { /* ignore */ }
    fs.writeFileSync(`${OUT}/report.md`, `# Accessibility audit - ${new Date().toISOString()}\n\nDensity ${DENSITY} dpi -> 48 dp = ${MIN_PX} px. Totals over ${totals.screens} screens: ${totals.unlabelled} tappable controls without a label, ${totals.small} touch targets under 48 dp, ${totals.fieldsNoLabel} text fields without a label.\n\n${report.join('\n')}`);
  });

  it('audits every main screen', async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await audit('Login');
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await readyOnHome();
    await audit('Home');
    await HomePage.visitsTab.click();
    await audit('Visits tab');
    await HomePage.sitesTab.click();
    await expect(SitesPage.heading).toBeDisplayed({ wait: 20000 });
    await audit('Sites tab');
    await SitesPage.createSiteButton.click();
    await expect(CreateSitePage.title).toBeDisplayed();
    await audit('Create Site (top)');
    await recoverToHome(); // Back from Create Site may ask to discard - recover to the tab bar
    await HomePage.teamTab.click();
    await browser.pause(4000);
    await audit('Team tab');
    await HomePage.profileTab.click();
    await audit('Profile tab');
    await HomePage.homeTab.click();

    const site = await createSite({ name: uniqueName('A11y') });
    await reopenApp();
    await VisitFlow.openAddVisit();
    await audit('Add Visit - pick a site');
    await VisitFlow.chooseExistingSite(site.name);
    await audit('Add Visit Details');
    await VisitFlow.tickDisease(DISEASE_LABEL.AI);
    await VisitFlow.proceed();
    await $('android=new UiSelector().descriptionStartsWith("Guidelines for Sample Collection")').waitForExist({ timeout: 15000 });
    await audit('Guidelines');
    await VisitFlow.passGuidelines().catch(async () => { await byDesc('Proceed').click(); });
    await audit('What are you collecting');
    await VisitFlow.chooseCollection('Environmental samples');
    await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
    await audit('Sample types');
    await VisitFlow.addSamples('Air', 1);
    await VisitFlow.proceed();
    await browser.pause(2000);
    await audit('Barcodes');
    await VisitFlow.generateBarcodes([`A11Y${Date.now().toString(36).toUpperCase()}`]);
    await VisitFlow.saveAndContinue();
    await VisitFlow.reviewVisit();
    await audit('Review');
    await recoverToHome();

    await bigFontCheck(1.3, site);
    await bigFontCheck(2.0, site);
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0');
    await driver.terminateApp(APP_ID);
    await driver.activateApp(APP_ID);
    await passProjectPickerIfShown().catch(() => {});
  });
});
