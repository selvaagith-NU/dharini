// Page Object for the "Create Site" form (Sites tab -> "Create Site").
//
// Sections, top to bottom:
//   Site Details      name, diseases (AI/FMD/LSD), farm type (appears after a
//                     disease is picked), site type, consent, no. of workers
//   Site Address      address, state, district, pincode, location, lat/long
//   Assigning Collectors   one or MORE collectors (shown as chips)
//   Contact Details   name, phone, photos, comments (max 200)
//   Collection Plan   start date, frequency, days, duration (months)
//   [Create Site] button
import {
  byDesc,
  inputByHint,
  scrollIntoView,
  typeInto,
  pickFromSheet,
  isSheetOpen,
  controlBelow,
  closeKeyboard,
  waitUntilOnline,
} from '../support/ui.js';

export const MESSAGES = {
  fillRequired: 'Please fill all the required fields',
  selectOneDay: 'Please select at least one day',
};

class CreateSitePage {
  get title() {
    return $('//*[@content-desc="Create Site" and @clickable="false"]');
  }
  get submitButton() {
    return $('//*[@content-desc="Create Site" and @clickable="true"]');
  }
  get backButton() {
    return byDesc('Back');
  }

  // ---------- Site Details ----------
  async setSiteName(name) {
    const el = await scrollIntoView(() => byDesc('Name of Site'), { label: '"Name of Site"' });
    void el;
    await typeInto(await controlBelow('Name of Site'), name);
  }

  async toggleDisease(shortName) {
    const chip = await scrollIntoView(() => byDesc(shortName), { label: `disease "${shortName}"` });
    await chip.click();
    await browser.pause(400);
  }

  // Farm type chips ("Poultry Farm", "Cattle Farm"...) appear only after a
  // disease is selected.
  farmType(label) {
    return byDesc(label);
  }
  async selectFarmType(label) {
    const chip = await scrollIntoView(() => this.farmType(label), { label: `farm type "${label}"` });
    await chip.click();
    await browser.pause(400);
  }
  // Sub type chips (e.g. Broiler / Layer for Poultry Farm).
  async selectSubType(label) {
    const chip = await scrollIntoView(() => byDesc(label), { label: `sub type "${label}"` });
    await chip.click();
  }

  async selectSiteType(label /* Private | Government | Corporate */) {
    const opt = await scrollIntoView(() => byDesc(label), { label: `site type "${label}"` });
    await opt.click();
  }

  async selectConsent(label /* Yes | No */) {
    const opt = await scrollIntoView(() => byDesc(label), { label: `consent "${label}"` });
    await opt.click();
  }

  async setWorkers(value) {
    await scrollIntoView(() => byDesc('No. of Workers'), { label: '"No. of Workers"' });
    await typeInto(await controlBelow('No. of Workers'), value);
  }

  // ---------- Site Address ----------
  async setAddress(text) {
    await scrollIntoView(() => byDesc('Address'), { label: '"Address"' });
    await typeInto(await controlBelow('Address'), text);
  }

  async selectState(name) {
    await scrollIntoView(() => byDesc('State'), { label: '"State"' });
    await (await controlBelow('State')).click();
    await pickFromSheet(name);
  }

  async selectDistrict(name) {
    await scrollIntoView(() => byDesc('District'), { label: '"District"' });
    await (await controlBelow('District')).click();
    await pickFromSheet(name);
  }

  async setPincode(value) {
    await scrollIntoView(() => byDesc('Pincode'), { label: '"Pincode"' });
    await typeInto(await controlBelow('Pincode'), value);
  }

  // ---------- Assigning Collectors ----------
  // Adds collectors one by one, using the full names shown in the list
  // (first + last name), e.g. ['E2E CollectorTwo', 'E2E CollectorThree'].
  // After each pick it checks the collector's chip appeared, while the chip is
  // still on screen (Flutter does not build elements that are off screen).
  async addCollectors(names) {
    for (const name of names) {
      await scrollIntoView(() => byDesc('Select Collectors'), { label: '"Select Collectors"' });
      await (await controlBelow('Select Collectors')).click();
      await pickFromSheet(name, { retry: false });
      if (await isSheetOpen()) {
        await driver.back();
        await browser.pause(400);
      }
      await scrollIntoView(() => this.collectorChip(name), { label: `the chip for "${name}"` });
    }
  }

  // The chip of a selected collector (labelled with the collector's full name).
  collectorChip(name) {
    return byDesc(name);
  }

  // Remove a selected collector by tapping the X on its chip.
  async removeCollector(name) {
    const chip = await scrollIntoView(() => this.collectorChip(name), { label: `the chip for "${name}"` });
    // The X is the clickable element inside/at the right end of the chip.
    const x = await chip.$('//*[@clickable="true"]');
    if (await x.isExisting()) await x.click();
    else await chip.click();
    await browser.pause(400);
  }

  // How the empty collectors box reads: before any pick vs after one.
  get addAnotherCollectorHint() {
    return byDesc('Add another collector');
  }

  // ---------- Contact Details ----------
  async setContactName(name) {
    await scrollIntoView(() => byDesc('Contact Details'), { label: '"Contact Details"' });
    await typeInto(await controlBelow('Name'), name);
  }

  async setPhone(value) {
    await scrollIntoView(() => byDesc('Phone Number'), { label: '"Phone Number"' });
    await typeInto(await controlBelow('Phone Number'), value);
  }

  async setComments(text) {
    await scrollIntoView(() => byDesc('Comments'), { label: '"Comments"' });
    await typeInto(await controlBelow('Comments'), text);
  }

  // ---------- Collection Plan ----------
  async selectFrequency(label /* Once | Daily | Weekly | Fortnightly | Monthly | Quarterly */) {
    await scrollIntoView(() => byDesc('Collection Frequency'), { label: '"Collection Frequency"' });
    await (await controlBelow('Collection Frequency')).click();
    await pickFromSheet(label);
  }

  dayCheckbox(day) {
    return $(`//android.widget.CheckBox[@content-desc="${day}"]`);
  }
  async toggleDay(day /* Monday ... */) {
    const box = await scrollIntoView(() => this.dayCheckbox(day), { label: `day "${day}"` });
    await box.click();
  }

  async setDuration(months) {
    await scrollIntoView(() => byDesc('Duration'), { label: '"Duration"' });
    await typeInto(await controlBelow('Duration'), months);
  }

  // ---------- Submit ----------
  // Waits until the app is ONLINE first: a save made while the app thinks it
  // is offline only goes to the phone's offline queue.
  async submit() {
    await waitUntilOnline();
    await closeKeyboard();
    const btn = await scrollIntoView(() => this.submitButton, { label: 'the "Create Site" button' });
    await btn.click();
  }

  // Any message on screen whose text contains `text` (errors, snackbars).
  message(text) {
    return $(`android=new UiSelector().descriptionContains("${text}")`);
  }

  // Fill every REQUIRED field with valid values. Pass overrides to change one
  // (or set it to null to leave that field empty for a negative test).
  async fillRequired(data = {}) {
    const d = { ...VALID_SITE, ...data };
    const step = (what) => console.log(`[create-site] ${what}`);
    step('name');
    if (d.name !== null) await this.setSiteName(d.name);
    step('diseases');
    for (const disease of d.diseases ?? []) await this.toggleDisease(disease);
    step('farm type');
    if (d.farmType) await this.selectFarmType(d.farmType);
    step('sub type');
    if (d.subType) await this.selectSubType(d.subType);
    step('site type');
    if (d.siteType) await this.selectSiteType(d.siteType);
    step('consent');
    if (d.consent) await this.selectConsent(d.consent);
    step('address');
    if (d.address !== null) await this.setAddress(d.address);
    step('state');
    if (d.state) await this.selectState(d.state);
    step('district');
    if (d.district) await this.selectDistrict(d.district);
    step('pincode');
    if (d.pincode !== null) await this.setPincode(d.pincode);
    step('collectors');
    if (d.collectors?.length) await this.addCollectors(d.collectors);
    step('days');
    for (const day of d.days ?? []) await this.toggleDay(day);
    step('duration');
    if (d.duration !== null) await this.setDuration(d.duration);
  }
}

// A valid site. Tests override only what they are about.
export const VALID_SITE = {
  name: 'Auto Site',
  diseases: ['AI'],
  farmType: 'Poultry Farm',
  subType: 'Broiler',
  siteType: 'Private',
  consent: 'Yes',
  address: 'MG Road, Bengaluru',
  state: 'Karnataka',
  district: 'Bengaluru Urban',
  pincode: '560001',
  collectors: ['E2E CollectorTwo'],
  days: ['Monday'],
  duration: '1',
};

export default new CreateSitePage();
