// Page Object for the whole "collect samples at a site" journey:
//
//   Home "Add Visit" -> Select Site -> Add Visit Details (diseases + disease
//   questions) -> Guidelines -> What are you collecting? (Clinical /
//   Environmental / Both) -> Animal/Bird Metadata -> sample types + counts ->
//   barcodes (Bulk Generate) -> "Sample Added Successfully" (Add another
//   animal / Continue to Environmental / Review Visit) -> Visit Details review
//   (Visited by) -> Submit Visit -> "Visit saved successfully".
//
// Learned from the real screens (tools/explore-visit-flow.explore.js).
import HomePage from './home.page.js';
import { byDesc, closeKeyboard, controlBelow, scrollIntoView } from '../support/ui.js';

const textInputs = () => $$('//android.widget.EditText');

// Tap the first element whose label is `desc` (or starts with it), waiting
// for it to appear. Several matches are fine: the first one is used.
async function tap(desc, { startsWith = false, timeout = 15000 } = {}) {
  const sel = startsWith
    ? `android=new UiSelector().descriptionStartsWith("${desc}").clickable(true)`
    : `//*[@content-desc="${desc}"]`;
  let el;
  // check the COUNT first: indexing an empty result throws "Index out of bounds!" instead of waiting (run #9, 3 Dec)
  await browser.waitUntil(async () => { const all = await $$(sel); if (all.length === 0) return false; el = all[0]; return true; }, {
    timeout,
    timeoutMsg: `"${desc}" did not appear`,
  });
  await el.click();
  await browser.pause(1200);
}

// ---------- generic form helpers (label-relative) ----------

// Type into the input right below a label.
async function typeBelow(label, value) {
  if (value === undefined || value === null) return;
  await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
  const input = await controlBelow(label);
  await input.click();
  await input.clearValue().catch(() => {});
  await input.addValue(String(value));
  await closeKeyboard();
}

// Open the dropdown right below a label and tap an option in its sheet.
async function pickBelow(label, option) {
  if (option === undefined || option === null) return;
  await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
  await (await controlBelow(label)).click();
  await browser.pause(800);
  await tap(option);
}

// The right-most clickable element on the same row as `label` (a toggle, a
// "+" button...).
async function rowControl(label) {
  const lab = await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
  const { y } = await lab.getLocation();
  let best;
  let bestX = -1;
  for (const c of await $$('//*[@clickable="true"]')) {
    const p = await c.getLocation().catch(() => null);
    if (p && Math.abs(p.y - y) < 60 && p.x > bestX) {
      best = c;
      bestX = p.x;
    }
  }
  if (!best) throw new Error(`No control on the row of "${label}"`);
  return best;
}

// "+" of a counter ( -  1  + ) shown UNDER its label: the right-most
// clickable element within ~200 px below the label.
async function counterPlus(label) {
  let lab = await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
  const { height, width } = await driver.getWindowSize();
  // Make sure the counter row under the label is above the bottom button bar.
  if ((await lab.getLocation()).y > height * 0.6) {
    await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.4), direction: 'down', percent: 0.6 });
    await browser.pause(500);
    lab = await byDesc(label);
  }
  const { y } = await lab.getLocation();
  let best;
  let bestX = -1;
  for (const c of await $$('//*[@clickable="true"]')) {
    const p = await c.getLocation().catch(() => null);
    if (!p || p.y <= y || p.y - y > 200 || p.y > height * 0.88) continue; // skip the bottom button bar
    const d = await c.getAttribute('content-desc').catch(() => '');
    if (d && d !== 'null') continue; // "+"/"-" have no label; "Proceed" etc. do
    if (p.x > bestX) {
      best = c;
      bestX = p.x;
    }
  }
  if (!best) {
    const fs = await import('node:fs');
    fs.mkdirSync('./screenshots', { recursive: true });
    fs.writeFileSync('./screenshots/counter-fail.xml', await driver.getPageSource());
    throw new Error(`No counter under "${label}" (screen saved to screenshots/counter-fail.xml)`);
  }
  return best;
}

// Yes/No radio pair under a question: the left radio is Yes, the right is No.
async function answerYesNo(question, answer) {
  if (!answer) return;
  const q = await scrollIntoView(() => byDesc(question), { label: `"${question}"` });
  const { y } = await q.getLocation();
  const radios = [];
  for (const r of await $$('//android.widget.RadioButton')) {
    const p = await r.getLocation().catch(() => null);
    if (p && p.y > y && p.y - y < 220) radios.push({ r, x: p.x });
  }
  radios.sort((a, b) => a.x - b.x);
  if (radios.length < 2) throw new Error(`Yes/No not found under "${question}"`);
  await radios[answer === 'Yes' ? 0 : 1].r.click();
  await browser.pause(600);
}

async function tickCheckbox(label) {
  const box = await scrollIntoView(() => $(`//android.widget.CheckBox[@content-desc="${label}"]`), { label: `checkbox "${label}"` });
  await box.click();
  await browser.pause(400);
}

class VisitFlowPage {
  // ---------- disease questions on "Add Visit Details" ----------
  // AI: all fields. Leave a key out to skip that field.
  async fillAiQuestions(a) {
    await typeBelow('Number of sheds', a.sheds);
    await typeBelow('Shed capacity', a.shedCapacity);
    await typeBelow('Number of birds in the shed', a.birds);
    await typeBelow('Farm capacity', a.farmCapacity);
    await typeBelow('Farm size', a.farmSize);
    await answerYesNo('Mortality Observed in Shed', a.mortality);
    await answerYesNo('Active Infections Present?', a.activeInfections);
    if (a.activeInfections === 'Yes' && a.activeCount > 1) {
      for (let i = 1; i < a.activeCount; i++) await (await counterPlus('Number of Active Infections')).click();
    }
    await answerYesNo('Suspected Positives?', a.suspected);
    if (a.suspected === 'Yes' && a.suspectedCount > 1) {
      for (let i = 1; i < a.suspectedCount; i++) await (await counterPlus('Number of Suspected Positives')).click();
    }
  }

  // FMD / LSD: species + herd size (one row), total animals, Yes/No questions.
  async fillLivestockQuestions(l) {
    await pickBelow('Species', l.species);
    await typeBelow('Herd Size', l.herdSize);
    await typeBelow('Total Animals at Site', l.totalAnimals);
    await answerYesNo('Active Infections Present?', l.activeInfections);
    await answerYesNo('Suspected Positives?', l.suspected);
  }

  // A tap meant for a field near the bottom can land on the pinned "Proceed"
  // and open Guidelines too early; go back to the form if that happened.
  async backToVisitDetailsIfAhead() {
    const ahead = await $('android=new UiSelector().descriptionStartsWith("Guidelines for Sample Collection")').isExisting();
    if (ahead && !(await byDesc('Add Visit Details').isExisting())) {
      console.log('[visit] form jumped to Guidelines early - going back to Add Visit Details');
      await (await $$('~Back'))[0].click();
      await byDesc('Add Visit Details').waitForExist({ timeout: 10000 });
      await browser.pause(800);
    }
  }

  async setVisitComment(text) {
    await this.backToVisitDetailsIfAhead();
    const box = await scrollIntoView(() => $('//android.widget.EditText[@hint="Add some more information here..."]'), { label: 'visit comment box' });
    await box.click();
    await box.addValue(text);
    await closeKeyboard();
  }

  // ---------- Select Site ----------
  get selectSiteTitle() {
    return byDesc('Select Site');
  }

  // Home -> "Add Visit". The tap can be lost while Home is still loading, so
  // tap again until "Select Site" opens.
  async openAddVisit() {
    await browser.pause(1500);
    for (let i = 0; i < 3; i++) {
      await HomePage.addVisitButton.click();
      const opened = await this.selectSiteTitle.waitForExist({ timeout: 6000 }).then(
        () => true,
        () => false
      );
      if (opened) return;
    }
    throw new Error('"Add Visit" did not open the Select Site screen');
  }

  async chooseExistingSite(siteName) {
    const search = await $('//android.widget.EditText[@hint="Search sites by name..."]');
    await search.waitForExist({ timeout: 20000 });
    await search.click();
    await search.addValue(siteName);
    await closeKeyboard();
    await browser.pause(2000);
    // On the slower CI emulator the Nearby Sites list can still be LOADING (spinner) here (run #9, 3 Dec: card never
    // appeared within 15 s). Wait longer; if it is still missing, type the search again so the filter runs on the loaded list.
    const card = `android=new UiSelector().descriptionStartsWith("${siteName}").clickable(true)`;
    const appeared = await browser.waitUntil(async () => (await $$(card)).length > 0, { timeout: 30000, interval: 1000 }).then(() => true, () => false);
    if (!appeared) {
      console.log(`[select-site] "${siteName}" not listed after 30 s - typing the search again`);
      await search.click();
      await search.clearValue();
      await search.addValue(siteName);
      await closeKeyboard();
    }
    await tap(siteName, { startsWith: true, timeout: 30000 });
    await tap('Select Existing Site');
    await byDesc('Add Visit Details').waitForExist({ timeout: 20000 });
  }

  // ---------- Add Visit Details ----------
  // label e.g. 'AI - Avian Influenza', 'FMD - Foot & Mouth Disease'
  async tickDisease(label) {
    const box = await scrollIntoView(() => byDesc(label), { label: `disease "${label}"` });
    await box.click();
    await browser.pause(800);
  }

  async proceed() {
    await closeKeyboard();
    await tap('Proceed');
  }

  // Guidelines screen: just Proceed.
  async passGuidelines() {
    await $('android=new UiSelector().descriptionStartsWith("Guidelines for Sample Collection")').waitForExist({ timeout: 15000 });
    await tap('Proceed');
  }

  // ---------- What are you collecting? ----------
  // what: 'Clinical samples' | 'Environmental samples' | 'Both'
  // startWith (only for Both): 'Clinical samples' | 'Environmental samples'
  async chooseCollection(what, startWith) {
    await byDesc('What are you collecting?').waitForExist({ timeout: 15000 });
    await tap(what);
    if (what === 'Both') {
      const opts = await $$(`//*[@content-desc="${startWith}"]`);
      await opts[opts.length - 1].click(); // the "start with" copy is the last one
      await browser.pause(600);
    }
    await tap('Proceed');
  }

  // ---------- Animal / Bird metadata ----------
  // Fill only what is given. idLabel: 'Bird ID' (AI) or 'Animal Tag ID' (FMD/LSD).
  async fillAnimal({ idLabel, id, ageYears, ageMonths, breed, species, gender, vaccination } = {}) {
    await byDesc('Animal/Bird Metadata').waitForExist({ timeout: 15000 });
    const type = async (label, value) => {
      if (value === undefined) return;
      await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
      const input = await controlBelow(label);
      await input.click();
      await input.addValue(String(value));
      await closeKeyboard();
    };
    const pick = async (label, value) => {
      if (value === undefined) return;
      await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
      await (await controlBelow(label)).click();
      await tap(value);
    };
    if (idLabel) await type(idLabel, id);
    await type('Age (Years)', ageYears);
    await type('Age (Months)', ageMonths);
    await type('Breed', breed);
    await pick('Species', species);
    await pick('Gender', gender);
    // The label is "Vaccination stage" on the AI form, "Vaccination Stage" on FMD/LSD.
    if (vaccination !== undefined) {
      const label = (await byDesc('Vaccination Stage').isExisting()) ? 'Vaccination Stage' : 'Vaccination stage';
      await pick(label, vaccination);
    }
  }

  // FMD/LSD animal: the extra fields below the common ones.
  async fillLivestockAnimal({ diseaseHistory = [], milkWithin, milkBefore, fever, vectors = [] } = {}) {
    if (diseaseHistory.length) {
      await scrollIntoView(() => byDesc('Disease History'), { label: '"Disease History"' });
      await (await controlBelow('Disease History')).click();
      await browser.pause(800);
      for (const h of diseaseHistory) await tap(h);
      await tap('Done');
    }
    await typeBelow('Avg. Milk Production (L/day) - Within 1 Year', milkWithin);
    await typeBelow('Avg. Milk Production (L/day) - Before 1 Year', milkBefore);
    if (fever) await (await rowControl('Fever Observed?')).click();
    for (const v of vectors) await tickCheckbox(v);
  }

  // AI bird: the three "Drop in ..." toggles.
  async fillBirdSigns({ feed, water, eggs } = {}) {
    if (feed) await (await rowControl('Drop in Feed Intake')).click();
    if (water) await (await rowControl('Drop in Water Intake')).click();
    if (eggs) await (await rowControl('Drop in Egg Production')).click();
  }

  // Choose an already-recorded animal from "Existing Animal/Bird Metadata".
  // Returns the option labels that were offered.
  async chooseExistingAnimal(labelPart) {
    await (await controlBelow('Existing Animal/Bird Metadata')).click();
    await browser.pause(1000);
    const offered = [];
    for (const b of await $$('//android.widget.Button')) {
      const d = await b.getAttribute('content-desc').catch(() => '');
      if (d && d !== 'null') offered.push(d);
    }
    if (labelPart) await tap(labelPart, { startsWith: false }).catch(async () => {
      const m = (await $$(`android=new UiSelector().descriptionContains("${labelPart}")`))[0];
      await m.click();
    });
    return offered;
  }

  // The text currently in the input under a label (e.g. a pre-filled Animal Tag ID).
  async fieldValue(label) {
    await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
    const input = await controlBelow(label);
    return ((await input.getText().catch(() => '')) || '').trim();
  }

  // Open "Choose Animal ID" and list what it offers, then close it again.
  async existingAnimalOptions() {
    await scrollIntoView(() => byDesc('Existing Animal/Bird Metadata'), { label: '"Existing Animal/Bird Metadata"' });
    const before = new Set();
    for (const e of await $$('//*[@content-desc]')) before.add(await e.getAttribute('content-desc').catch(() => ''));
    await (await controlBelow('Existing Animal/Bird Metadata')).click();
    await browser.pause(1200);
    const offered = [];
    for (const e of await $$('//*[@content-desc]')) {
      const d = await e.getAttribute('content-desc').catch(() => '');
      if (d && d !== 'null' && !before.has(d)) offered.push(d);
    }
    return offered;
  }

  // After picking an existing animal the form is replaced by a summary
  // ("Reusing registered site metadata": Animal Tag ID, Breed, Gender, Age,
  // Vaccination, Fever Observed) and the button is "Use Selected Animal".
  // Returns the summary lines, e.g. { 'Animal Tag ID': 'X', Breed: 'Gir' }.
  async selectedAnimalSummary() {
    await byDesc('Use Selected Animal').waitForExist({ timeout: 10000, timeoutMsg: 'No "Use Selected Animal" summary after picking the animal' });
    const summary = {};
    for (const e of await $$('android=new UiSelector().descriptionContains("\n")')) {
      const [k, ...v] = ((await e.getAttribute('content-desc').catch(() => '')) || '').split('\n');
      if (k && v.length) summary[k.trim()] = v.join(' ').trim();
    }
    return summary;
  }

  async useSelectedAnimal() {
    const btn = await scrollIntoView(() => byDesc('Use Selected Animal'), { label: '"Use Selected Animal"' });
    await btn.click();
    await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
  }

  // Pick the existing animal whose label contains `tag` (opens the list if needed).
  async pickExistingAnimal(tag) {
    const option = async () => (await $$(`android=new UiSelector().descriptionContains("${tag}").clickable(true)`))[0] ?? $('~__none__');
    if (!(await (await option()).isExisting())) {
      await (await controlBelow('Existing Animal/Bird Metadata')).click();
      await browser.pause(1200);
    }
    const search = await $('//android.widget.EditText[@hint="Search..."]');
    if (await search.isExisting()) {
      await search.click();
      await search.addValue(tag);
      await closeKeyboard();
      await browser.pause(700);
    }
    await browser.waitUntil(async () => (await option()).isExisting(), { timeout: 10000, timeoutMsg: `Animal "${tag}" is not offered under Choose Animal ID` });
    await (await option()).click();
    await browser.pause(1200);
  }

  async continueToSamples() {
    await closeKeyboard();
    const btn = await scrollIntoView(() => byDesc('Continue to Sample Selection'), { label: '"Continue to Sample Selection"' });
    await btn.click();
    await byDesc('Select types and enter count per type').waitForExist({ timeout: 15000 });
  }

  // ---------- Sample types ----------
  // Tap the "+" of a sample type row `count` times.
  async addSamples(typeName, count = 1) {
    const label = await scrollIntoView(() => byDesc(typeName), { label: `sample type "${typeName}"` });
    const { y } = await label.getLocation();
    for (let i = 0; i < count; i++) {
      let plus;
      let bestX = -1;
      for (const c of await $$('//*[@clickable="true"]')) {
        const p = await c.getLocation().catch(() => null);
        if (p && Math.abs(p.y - y) < 60 && p.x > bestX) {
          plus = c;
          bestX = p.x;
        }
      }
      if (!plus) throw new Error(`No "+" found for sample type "${typeName}"`);
      await plus.click();
      await browser.pause(500);
    }
  }

  // The "Total Samples Selected" number.
  async totalSelected() {
    // Below a long list of sample types: scroll to it first.
    const label = await scrollIntoView(() => byDesc('Total Samples Selected'), { label: '"Total Samples Selected"' });
    const { y } = await label.getLocation();
    for (const e of await $$('//*[@content-desc]')) {
      const d = await e.getAttribute('content-desc').catch(() => '');
      const p = await e.getLocation().catch(() => null);
      if (/^\d+$/.test(d) && p && p.y > y && p.y - y < 200) return Number(d);
    }
    throw new Error('Could not read Total Samples Selected');
  }

  get proceedButton() {
    return byDesc('Proceed');
  }

  // ---------- Environmental Data (optional per-type details) ----------
  // Some environmental sample types (e.g. Feed) open an "Environmental Data"
  // screen before the barcodes. Fill EVERYTHING on it: every dropdown gets its
  // first option, every Yes/No gets "Yes". Returns true if the screen appeared.
  async fillEnvironmentalDataIfShown() {
    const shown = await byDesc('Environmental Data').waitForExist({ timeout: 5000 }).then(
      () => true,
      () => false
    );
    if (!shown) return false;
    const { height, width } = await driver.getWindowSize();
    for (let page = 0; page < 6; page++) {
      // dropdowns still saying "Select an option"
      for (let guard = 0; guard < 10; guard++) {
        let dd;
        for (const d of await $$('//*[@content-desc="Select an option"]')) {
          const p = await d.getLocation().catch(() => null);
          if (p && p.y > height * 0.1 && p.y < height * 0.88) {
            dd = d;
            break;
          }
        }
        if (!dd) break;
        await dd.click();
        await browser.pause(900);
        const opts = [];
        for (const b of await $$('//android.widget.Button')) {
          const d = await b.getAttribute('content-desc').catch(() => '');
          const p = await b.getLocation().catch(() => null);
          if (d && d !== 'null' && d !== 'Dismiss' && p && p.y > height * 0.3) opts.push(b);
        }
        if (!opts.length) {
          await driver.back();
          break;
        }
        await opts[0].click();
        await browser.pause(700);
      }
      // Yes/No pairs: tap the left radio of every unanswered pair on screen
      const radios = [];
      for (const r of await $$('//android.widget.RadioButton')) {
        const p = await r.getLocation().catch(() => null);
        if (p && p.y < height * 0.88) radios.push({ r, ...p, checked: await r.getAttribute('checked') });
      }
      const rows = {};
      for (const r of radios) (rows[Math.round(r.y / 40)] ||= []).push(r);
      for (const row of Object.values(rows)) {
        if (row.some((r) => r.checked === 'true')) continue;
        row.sort((a, b) => a.x - b.x);
        await row[0].r.click();
        await browser.pause(400);
      }
      const before = await driver.getPageSource();
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.5), direction: 'down', percent: 0.7 });
      await browser.pause(600);
      if ((await driver.getPageSource()) === before) break; // reached the bottom
    }
    // Evidence of what was filled (scroll back up first).
    for (let k = 0; k < 4; k++) {
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.5), direction: 'up', percent: 1 });
    }
    const fs = await import('node:fs');
    fs.mkdirSync('./screenshots', { recursive: true });
    await driver.saveScreenshot('./screenshots/environmental-data-filled.png');
    await tap('Continue to Barcode Entry');
    return true;
  }

  // ---------- Barcodes ----------
  // One "Bulk Generate" box per selected sample type, in screen order.
  // prefixes: one prefix per sample type, e.g. ['BCX123'].
  async generateBarcodes(prefixes) {
    await browser.waitUntil(async () => (await textInputs()).length > 0, { timeout: 15000 });
    const { height, width } = await driver.getWindowSize();
    // Each sample type has a prefix box + "Generate" on one row. Fill the next
    // EMPTY prefix box on screen; scroll down when none is visible.
    for (const prefix of prefixes) {
      let done = false;
      for (let attempt = 0; attempt < 10 && !done; attempt++) {
        // A section still WITHOUT barcodes shows "Enter a prefix and tap
        // Generate to auto-fill barcodes…" just under its Generate button.
        // After generating, the section's prefix box empties itself again,
        // so "empty box" alone would pick an already-done section.
        const hintYs = [];
        for (const h of await $$('android=new UiSelector().descriptionStartsWith("Enter a prefix and tap Generate")')) {
          const p = await h.getLocation().catch(() => null);
          if (p) hintYs.push(p.y);
        }
        for (const generate of await $$('//*[@content-desc="Generate"]')) {
          const gy = (await generate.getLocation().catch(() => null))?.y;
          if (gy === undefined || gy > height * 0.88) continue;
          if (hintYs.length && !hintYs.some((hy) => hy > gy && hy - gy < 300)) continue; // already generated
          let box;
          for (const t of await textInputs()) {
            const p = await t.getLocation().catch(() => null);
            if (p && Math.abs(p.y - gy) < 60) box = t;
          }
          if (!box || ((await box.getText().catch(() => '')) || '').trim() !== '') continue;
          await box.click();
          await box.addValue(prefix);
          await closeKeyboard();
          await browser.pause(400);
          // Closing the keyboard moves the page and rebuilds the buttons, so
          // find the "Generate" on the box's row again before tapping it.
          const by = (await box.getLocation().catch(() => null))?.y ?? gy;
          let gen;
          let bestDy = Infinity;
          for (const g of await $$('//*[@content-desc="Generate"]')) {
            const p = await g.getLocation().catch(() => null);
            if (p && Math.abs(p.y - by) < bestDy) {
              gen = g;
              bestDy = Math.abs(p.y - by);
            }
          }
          // Check it worked: the section's "Enter a prefix and tap Generate"
          // hint disappears once its barcodes are filled. A tap made while
          // the keyboard was closing can be lost - then type + tap again.
          const stillEmpty = async () => {
            const rowY = (await box.getLocation().catch(() => null))?.y;
            if (rowY === undefined) return false; // the row moved away = it filled
            for (const h of await $$('android=new UiSelector().descriptionStartsWith("Enter a prefix and tap Generate")')) {
              const p = await h.getLocation().catch(() => null);
              if (p && p.y > rowY && p.y - rowY < 300) return true;
            }
            return false;
          };
          for (let tries = 0; tries < 3 && !done; tries++) {
            await (gen ?? generate).click();
            await browser.pause(1200);
            if (!(await stillEmpty())) { done = true; break; }
            console.log(`[barcodes] Generate for "${prefix}" did not fill the section (try ${tries + 1}) - retrying`);
            if (((await box.getText().catch(() => '')) || '').trim() === '') {
              await box.click();
              await box.addValue(prefix);
              await closeKeyboard();
              await browser.pause(600);
            }
          }
          if (!done) throw new Error(`Generate did not fill the barcodes for "${prefix}"`);
          break;
        }
        if (!done) {
          await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.5), direction: 'down', percent: 0.7 });
          await browser.pause(600);
        }
      }
      if (!done) throw new Error(`No empty barcode prefix box found for "${prefix}"`);
    }
    // back to the top for the next steps
    for (let k = 0; k < 6; k++) {
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.5), direction: 'up', percent: 1 });
    }
  }

  // Quantity + unit + comment for the NEXT sample whose quantity is still
  // empty (an empty field still shows its "Quantity" hint; a filled one does
  // not), scrolling down to it if needed. Call once per sample, in order.
  async fillNextSampleDetails({ quantity, unit, comment } = {}) {
    const { height, width } = await driver.getWindowSize();
    const swipe = () =>
      driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.4), direction: 'down', percent: 0.6 });
    // start from the top of the page
    for (let k = 0; k < 6; k++) {
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.5), direction: 'up', percent: 1 });
    }
    let q;
    for (let k = 0; k < 12; k++) {
      for (const e of await $$('//android.widget.EditText[@hint="Quantity"]')) {
        const p = await e.getLocation().catch(() => null);
        if (p && p.y > height * 0.12 && p.y < height * 0.7) {
          q = e;
          break;
        }
      }
      if (q) break;
      await swipe();
      await browser.pause(500);
    }
    if (!q) throw new Error('No empty "Quantity" field found');
    await q.click();
    await q.addValue(String(quantity));
    await closeKeyboard();
    await browser.pause(400);
    // Measure AFTER typing: the keyboard can shift the page.
    const qy = (await q.getLocation()).y;
    if (unit) {
      // The Unit dropdown sits beside Quantity: take the "Unit" box nearest to it.
      let unitBox;
      let bestDy = Infinity;
      for (const u of await $$('~Unit')) {
        const p = await u.getLocation().catch(() => null);
        if (p && Math.abs(p.y - qy) < bestDy) {
          unitBox = u;
          bestDy = Math.abs(p.y - qy);
        }
      }
      if (!unitBox || bestDy > 200) throw new Error(`No "Unit" dropdown next to the Quantity field (nearest ${bestDy}px away)`);
      await unitBox.click();
      await browser.pause(800);
      await tap(unit);
      await closeKeyboard();
    }
    if (comment) {
      // The comment box sits right under this sample's "Add Photos" link (its
      // placeholder text is not exposed, so find it by position).
      const findBox = async (afterY) => {
        let photos;
        for (const a of await $$('~Add Photos')) {
          const p = await a.getLocation().catch(() => null);
          if (p && p.y > afterY && (!photos || p.y < photos.y)) photos = p;
        }
        if (!photos) return undefined;
        let box;
        let bestY = Infinity;
        for (const t of await $$('//android.widget.EditText')) {
          const p = await t.getLocation().catch(() => null);
          if (p && p.y > photos.y && p.y < bestY) {
            box = t;
            bestY = p.y;
          }
        }
        return box;
      };
      // The keyboard can pop back up after choosing a unit and hide the box.
      await closeKeyboard();
      let box = await findBox(qy);
      for (let k = 0; k < 3 && !box; k++) {
        await swipe();
        await browser.pause(500);
        box = await findBox(height * 0.1);
      }
      if (!box) throw new Error('No comment box under the sample');
      await box.click();
      await box.addValue(comment);
      await closeKeyboard();
    }
  }

  // "Add Replicate" -> scanner -> "Enter manually" -> type -> "Check barcode"
  // -> "Use barcode". Returns the scanner's verdict text if it was rejected.
  async addReplicateManually(barcode, index = 0) {
    await (await $$('~Add Replicate'))[index].click();
    return this.enterBarcodeManually(barcode);
  }

  async enterBarcodeManually(barcode) {
    await tap('Enter manually');
    // The ENTER BARCODE sheet opens with its box already focused.
    let box;
    await browser.waitUntil(async () => (box = (await $$('//android.widget.EditText[@focused="true"]'))[0]) !== undefined, {
      timeout: 10000,
      timeoutMsg: 'The ENTER BARCODE box did not open',
    });
    await box.addValue(barcode);
    await closeKeyboard();
    await tap('Check barcode');
    await browser.pause(2500);
    // A refused barcode shows "Scan another" and the reason (e.g. "... is
    // already assigned to another sample."); the accept button is still drawn
    // but greyed out, so "it exists" is not "it was accepted".
    if (await byDesc('Scan another').isExisting()) return 'rejected';
    for (const label of ['Use barcode', 'Add & continue']) {
      const btn = await byDesc(label);
      if ((await btn.isExisting()) && (await btn.getAttribute('enabled')) === 'true') {
        await btn.click();
        await browser.pause(1200);
        return null;
      }
    }
    return 'rejected';
  }

  async saveAndContinue() {
    await closeKeyboard();
    await tap('Save & Continue');
    await byDesc('Sample Added Successfully').waitForExist({ timeout: 20000 });
  }

  // ---------- After a set of samples ----------
  get addAnotherAnimalButton() {
    return byDesc('Add another animal (Clinical)');
  }
  async continueToEnvironmental() {
    await tap('Continue to Environmental');
    await byDesc('Environmental Samples').waitForExist({ timeout: 15000 });
  }
  // The Review first gets the phone's location ("Fetching Location…" on the
  // Submit button). Seen 30 Nov: when the emulator has no fresh GPS fix the
  // spinner never stops, the app keeps the screen busy, every element lookup
  // times out and the emulator overloads (System UI froze twice). So send a
  // GPS fix right away and wait until the location is in.
  async reviewVisit() {
    await tap('Review Visit');
    await byDesc('Visit Details').waitForExist({ timeout: 20000 });
    const { EMULATOR_GPS } = await import('../support/fixtures.js');
    for (let i = 0; i < 6; i++) {
      await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 }).catch(() => {});
      await browser.pause(5000);
      const fetching = await $('android=new UiSelector().descriptionContains("Fetching Location")').isExisting().catch(() => true);
      if (!fetching) return;
      console.log(`[review] still "Fetching Location…" (${(i + 1) * 5}s) - sending the GPS position again`);
    }
    console.log('[review] location still not in after 30 s - continuing (Submit will wait)');
  }

  // ---------- Review + submit ----------
  async tickVisitor(name) {
    const row = await scrollIntoView(() => byDesc(name), { label: `visitor "${name}"` });
    await row.click();
    await browser.pause(400);
  }

  async submit() {
    const btn = await scrollIntoView(() => byDesc('Submit Visit'), { label: '"Submit Visit"' });
    await btn.click();
    await byDesc('Visit saved successfully').waitForExist({ timeout: 45000 });
  }

  // Success screen: "SUBMITTED  N Samples  <types>  Next Step  Deliver Samples to Lab"
  get savedTitle() {
    return byDesc('Visit saved successfully');
  }
  submittedCount(n) {
    return byDesc(`${n} Samples`);
  }
  async backToHome() {
    await tap('Back to Home');
  }
}

export { tap as tapByLabel, typeBelow, pickBelow, rowControl, answerYesNo, tickCheckbox };
export default new VisitFlowPage();
