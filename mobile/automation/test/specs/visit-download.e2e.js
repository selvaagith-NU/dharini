import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { loginAs } from '../flows/login.flow.js';
import HomePage from '../pageobjects/home.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { resetApp, APP_ID } from '../support/app.js';
import { byDesc, scrollIntoView } from '../support/ui.js';
import { createSite, waitForVisit, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { selectVisitsTab } from '../flows/visits-tab.flow.js';
import {
  COLLECTOR, PROJECT, runId, animalData, fillAnimal, collectBatch,
  startVisitViaAddVisit, reviewAndSubmit, recoverToHome, readyOnHome,
} from '../flows/visit.flow.js';

// Visits tab -> Completed -> the download icon on a visit card makes a CSV
// (opens in Excel) and opens Android's Share sheet. Columns:
//   site name, date visited, sample name, barcode, is replicate, volume,
//   unit, comment, collected by, latitude, longitude
//
// The test completes a visit with known data (2 samples + 1 replicate, with
// quantities, units and comments), downloads its CSV and compares EVERY row
// with what the server saved.
//
// Reading the file: the app writes it into its own private cache. That can
// only be read from outside when the APK is "debuggable" (see
// scripts/make-e2e-apk.sh). If it is not, the test still checks that the
// download produces the file and opens the Share sheet, then stops with a
// clear message instead of guessing.
const SITE_POINT = { latitude: '12.9461554', longitude: '77.5503844' };

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' });

function canReadAppFiles() {
  try {
    adb('shell', 'run-as', APP_ID, 'ls', 'cache');
    return true;
  } catch {
    return false;
  }
}

// Newest "<site>_visit_<time>.csv" in the app cache, as text.
function newestCsv(siteName) {
  const safe = siteName.replace(/[^\w\s]/g, '_');
  // The file name contains the site name, so it has spaces: list one name
  // per line, and pass the device command as ONE quoted string.
  const files = adb('shell', `run-as ${APP_ID} ls -1 cache`)
    .split('\n')
    .map((f) => f.trim())
    .filter((f) => f.startsWith(`${safe}_visit_`) && f.endsWith('.csv'))
    .sort();
  if (!files.length) return null;
  return { name: files.at(-1), text: adb('exec-out', `run-as ${APP_ID} cat 'cache/${files.at(-1)}'`) };
}

// Small CSV parser (quoted fields, commas and newlines inside quotes).
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

// Visits tab -> Completed -> the card of `siteName` -> its download icon.
async function downloadFromCompleted(siteName) {
  await HomePage.visitsTab.click();
  await byDesc('Your Visits').waitForExist({ timeout: 15000 });
  await selectVisitsTab('Completed');
  await browser.pause(2500);
  const first = async () => (await $$(`android=new UiSelector().descriptionContains("${siteName}")`))[0] ?? $('~__none__');
  const card = await scrollIntoView(first, { label: `completed card "${siteName}"` });
  await browser.saveScreenshot('./screenshots/completed-card.png');
  const r = { ...(await card.getLocation()), ...(await card.getSize()) };
  const { width } = await driver.getWindowSize();
  // the download icon: an unlabeled clickable on the right side of the card
  let icon;
  for (const c of await $$('//*[@clickable="true"]')) {
    const p = await c.getLocation().catch(() => null);
    const d = await c.getAttribute('content-desc').catch(() => '');
    if (!p || (d && d !== 'null' && !d.includes(siteName))) continue;
    if (p.x > width * 0.7 && p.y >= r.y - 20 && p.y <= r.y + r.height + 20) icon = c;
  }
  if (!icon) throw new Error(`No download icon on the completed card of "${siteName}"`);
  await icon.click();
}

describe('Completed visits - CSV / Excel download', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });

  beforeEach(readyOnHome);
  afterEach(async () => {
    // close the Share sheet if it is still open
    if ((await driver.getCurrentPackage().catch(() => APP_ID)) !== APP_ID) await driver.back();
    await recoverToHome();
  });

  it('the downloaded CSV has one correct row per sample (site, date, type, barcode, volume, unit, comment, collector, location)', async () => {
    const run = runId();
    const site = await createSite({ name: uniqueName('AI csv'), disease: 'AI' });
    await startVisitViaAddVisit({ site, disease: 'AI', collection: 'Clinical samples', comment: `csv ${run}` });
    await fillAnimal(animalData('AI', `CSV-${run}`));
    await VisitFlow.continueToSamples();
    const { barcodes } = await collectBatch(['Blood', 'Cloacal Swab'], `V${run}`); // 2 samples + 1 replicate
    await reviewAndSubmit();
    const visit = await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
    await recoverToHome();

    await downloadFromCompleted(site.name);

    // The Share sheet opens with the file
    await browser.waitUntil(async () => (await driver.getCurrentPackage()) !== APP_ID, {
      timeout: 15000, timeoutMsg: 'Tapping download did not open the Share sheet',
    });
    await browser.saveScreenshot('./screenshots/csv-share-sheet.png');
    fs.writeFileSync('./screenshots/csv-share-sheet.xml', await driver.getPageSource());
    await driver.back();

    if (!canReadAppFiles()) {
      throw new Error(
        'Download + Share sheet OK, but the CSV cannot be read: the APK is not debuggable. ' +
        'Rebuild the e2e APK as debuggable to check the file contents (see COVERAGE.md, V44).'
      );
    }
    const csv = newestCsv(site.name);
    expect(csv).not.toBeNull();
    fs.writeFileSync(`./screenshots/${csv.name}`, csv.text); // keep a copy to open in Excel
    const rows = parseCsv(csv.text);
    console.log(`[csv] ${csv.name}: ${rows.length} rows`, rows);

    // one row per sample saved on the server (2 samples + 1 replicate)
    const serverSamples = visit.samples ?? [];
    expect(rows.length).toBe(serverSamples.length);
    expect(rows.map((r) => r.barcode).sort()).toEqual([...barcodes].sort());

    // The date the collector visited, as on their phone in India (IST, UTC+5:30).
    const visitedDay = new Date(Date.parse(visit.visitedAt ?? visit.updatedAt) + 330 * 60000).toISOString().slice(0, 10);
    for (const r of rows) {
      const s = serverSamples.find((x) => x.barcode === r.barcode);
      expect(s).toBeDefined();
      expect(r['site name']).toBe(site.name);
      expect(r['date visited']).toBe(visitedDay);
      expect(r['sample name']).toBe(s.sampleType?.name ?? r['sample name']);
      expect(['Blood', 'Cloacal Swab']).toContain(r['sample name']);
      expect(Number(r.volume)).toBe(Number(s.quantity));
      expect(r.unit).toBe(s.unit ?? '');
      expect(r.comment).toBe(s.comment ?? '');
      expect(r['collected by']).toBe('E2E CollectorTwo');
      expect(r.latitude).toBe(SITE_POINT.latitude);
      expect(r.longitude).toBe(SITE_POINT.longitude);
    }
    // the values typed in the app
    const first = rows.find((r) => r.barcode === `V${run}0`);
    const second = rows.find((r) => r.barcode === `V${run}1`);
    expect(Number(first.volume)).toBe(5);
    expect(first).toMatchObject({ unit: 'mL', comment: 'auto: first sample' });
    expect(Number(second.volume)).toBe(2);
    expect(second).toMatchObject({ unit: 'g', comment: 'auto: second sample' });
    downloaded = { rows, run };
  });

  // F32 (found 2026-11-29): the database links the replicate to its original
  // (samples.originalSampleId), but the visits API does not send that link,
  // so the app's CSV says "is replicate: No" for every sample. Red until fixed.
  it('KNOWN BUG F32: the replicate is marked "is replicate: Yes" in the CSV', async () => {
    if (!downloaded) throw new Error('The CSV was not downloaded in the previous test');
    const { rows, run } = downloaded;
    expect(rows.find((r) => r.barcode === `V${run}R`)['is replicate']).toBe('Yes');
    expect(rows.filter((r) => r['is replicate'] === 'No').length).toBe(2);
  });
});

let downloaded; // { rows, run } from the first test, for the replicate check
