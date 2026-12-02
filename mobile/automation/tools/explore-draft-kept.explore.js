// EXPLORER (not a test): control for FC-4 step 4. On the CURRENT build only
// (no update), is a half-done visit (disease ticked, guidelines passed, app
// closed) offered as "Resume Visit Draft?" when Start Visit is tapped again?
//   A. made ONLINE, reopened online
//   B. made OFFLINE, reopened still offline
//   C. made OFFLINE, back online before reopening (what FC-4 step 4 did)
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-draft-kept.explore.js
import fs from 'node:fs';
import VisitFlow from '../test/pageobjects/visit-flow.page.js';
import { loginAs } from '../test/flows/login.flow.js';
import { resetApp, APP_ID } from '../test/support/app.js';
import { byDesc } from '../test/support/ui.js';
import { createSite, uniqueName, EMULATOR_GPS } from '../test/support/fixtures.js';
import { COLLECTOR, PROJECT, DISEASE_LABEL, passProjectPickerIfShown } from '../test/flows/visit.flow.js';
import { reopenApp, pickSiteOffline } from '../test/flows/offline.flow.js';
import { openUpcomingCard } from '../test/flows/visits-tab.flow.js';
import { goOffline, goOnline, ensureOnline, waitForOfflineBanner } from '../test/support/network.js';

const OUT = './explore-output/draft-kept';
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const note = (s) => { console.log(`[draft-kept] ${s}`); log.push(s); };

async function leaveDraft(siteName) {
  await pickSiteOffline(siteName);
  await VisitFlow.tickDisease(DISEASE_LABEL.AI);
  await VisitFlow.proceed();
  await VisitFlow.passGuidelines();
  await browser.pause(2000);
  await driver.terminateApp(APP_ID);
  await browser.pause(2000);
}

async function checkOffered(tag, siteName) {
  await openUpcomingCard(siteName);
  await browser.pause(3000);
  // (readWholeScreen does not see the dialog - ask for it directly)
  const dialog = await byDesc('Resume Visit Draft?').isExisting().catch(() => false);
  await browser.saveScreenshot(`${OUT}/${tag}-card-opened.png`);
  note(`${tag}: on opening the card, dialog shown by itself: ${dialog}`);
  if (dialog) { await byDesc('Start Fresh').click().catch(() => {}); return; }
  await byDesc('Start Visit').click().catch((e) => note(`${tag}: Start Visit tap failed: ${e.message.slice(0, 80)}`));
  await browser.pause(3000);
  await browser.saveScreenshot(`${OUT}/${tag}.png`);
  const offered = await byDesc('Resume Visit Draft?').isExisting().catch(() => false);
  note(`${tag}: "Resume Visit Draft?" offered: ${offered}`);
  if (offered) await byDesc('Start Fresh').click().catch(() => {});
}

describe('EXPLORE draft kept after the app is closed (current build, no update)', () => {
  before(async () => {
    ensureOnline();
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });
  after(() => {
    ensureOnline();
    fs.writeFileSync(`${OUT}/summary.txt`, `${log.join('\n')}\n`);
  });

  it('A. draft made online, reopened online', async () => {
    const site = await createSite({ name: uniqueName('Draft A') });
    await reopenApp();
    await leaveDraft(site.name);
    await driver.activateApp(APP_ID);
    await passProjectPickerIfShown().catch(() => {});
    await checkOffered('A-online', site.name);
  });

  it('B. draft made offline, reopened offline', async () => {
    const site = await createSite({ name: uniqueName('Draft B') });
    await reopenApp();
    await goOffline();
    await waitForOfflineBanner();
    await leaveDraft(site.name);
    await driver.activateApp(APP_ID);
    await passProjectPickerIfShown().catch(() => {});
    await checkOffered('B-offline', site.name);
    ensureOnline();
  });

  it('C. draft made offline, back online, then reopened', async () => {
    const site = await createSite({ name: uniqueName('Draft C') });
    await reopenApp();
    await goOffline();
    await waitForOfflineBanner();
    await leaveDraft(site.name);
    await goOnline();
    await browser.pause(5000);
    await reopenApp();
    await browser.pause(20000);
    await checkOffered('C-offline-then-online', site.name);
  });
});
