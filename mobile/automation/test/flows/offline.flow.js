// Shared steps for offline / sync tests (offline-logout, field-session-expiry,
// field-sync-interrupted, field-upgrade): the same short visit everywhere, so
// a change in the app's screens is fixed in ONE place.
import HomePage from '../pageobjects/home.page.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { APP_ID } from '../support/app.js';
import { byDesc, closeKeyboard } from '../support/ui.js';
import { DISEASE_LABEL, passProjectPickerIfShown } from './visit.flow.js';

// Close and reopen the app ONLINE so it downloads the latest sites (incl.
// ones just made through the API) and can use them offline.
export async function reopenApp({ settle = 4000 } = {}) {
  await driver.terminateApp(APP_ID);
  await browser.pause(1500);
  await driver.activateApp(APP_ID);
  await passProjectPickerIfShown();
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 45000 });
  await browser.pause(settle);
}

// Add Visit -> search the site in the phone's own list (works offline) ->
// Select Existing Site -> "Add Visit Details".
export async function pickSiteOffline(name) {
  await VisitFlow.openAddVisit();
  const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
  await search.waitForExist({ timeout: 20000 });
  await search.click();
  await search.addValue(name);
  await closeKeyboard();
  await browser.pause(2000);
  await (await $$(`android=new UiSelector().descriptionStartsWith("${name}").clickable(true)`))[0].click();
  await (await $('~Select Existing Site')).click();
  await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
}

// From "Add Visit Details": AI, environmental, one Air sample -> Review.
export async function shortVisitToReview(barcode) {
  await VisitFlow.tickDisease(DISEASE_LABEL.AI);
  await VisitFlow.proceed();
  await VisitFlow.passGuidelines();
  await VisitFlow.chooseCollection('Environmental samples');
  await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
  await VisitFlow.addSamples('Air', 1);
  await VisitFlow.proceed();
  await VisitFlow.generateBarcodes([barcode]);
  await VisitFlow.saveAndContinue();
  await VisitFlow.reviewVisit();
}

// Tap Submit Visit (waits out "Fetching Location…"). Offline the app saves it
// on the phone and syncs later.
export async function tapSubmit({ settle = 5000 } = {}) {
  const btn = await $('~Submit Visit');
  await btn.waitForExist({ timeout: 60000 });
  await btn.click();
  await browser.pause(settle);
}
