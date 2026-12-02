// EXPLORER (not a test), step 2: opens every dropdown / picker on the Create
// Site form and saves what appears, so page objects use the real UI.
//
//   npx wdio run ./wdio.conf.js --spec ./tools/explore-site-form.explore.js
//
// It never taps the final "Create Site" button.
import fs from 'node:fs';
import { loginAs } from '../test/flows/login.flow.js';
import HomePage from '../test/pageobjects/home.page.js';

const OUT = './explore-output/form';

async function snap(name) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}.xml`, await driver.getPageSource());
  await driver.saveScreenshot(`${OUT}/${name}.png`);
  console.log(`saved ${name}`);
}

// Try Android's own "scroll until visible" on a label.
async function scrollTo(desc) {
  const sel = `android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().description("${desc}"))`;
  try {
    await $(sel);
  } catch (e) {
    console.log(`scrollTo("${desc}") failed: ${e.message.split('\n')[0]}`);
  }
  return $(`~${desc}`);
}

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    console.log(`STEP "${name}" failed: ${e.message.split('\n')[0]}`);
    await snap(`fail-${name}`);
  }
}

describe('Explore Create Site form controls', () => {
  it('opens each control', async () => {
    // Put the emulator in Bengaluru, India (default is California).
    await driver.setGeoLocation({ latitude: 12.9716, longitude: 77.5946, altitude: 900 });

    await loginAs({ email: 'e2e-cadmin@example.com', otp: process.env.TEST_OTP || '123456', projectCode: 'E2E-001' });
    await HomePage.sitesTab.click();
    await $('~Create Site').click();
    await browser.pause(2500);

    await step('name', async () => {
      const name = await $('//android.widget.EditText[@hint="Enter site name"]');
      await name.click();
      await name.addValue('Explorer Site');
      if (await driver.isKeyboardShown()) await driver.hideKeyboard().catch(() => {});
    });

    await step('disease', async () => {
      await $('~AI').click();
      await browser.pause(800);
      await snap('10-after-AI');
      await $('~FMD').click();
      await browser.pause(800);
      await snap('11-after-AI-FMD');
    });

    await step('state', async () => {
      (await scrollTo('State'));
      await snap('20-state-area');
      const dd = await $('android=new UiSelector().description("Select an option").instance(0)');
      await dd.click();
      await browser.pause(1200);
      await snap('21-state-open');
      await driver.back();
      await browser.pause(800);
    });

    await step('collectors', async () => {
      await scrollTo('Select Collectors');
      await snap('30-collectors-area');
      // The collectors dropdown sits right under "Select Collectors".
      const dds = await $$('android=new UiSelector().description("Select an option")');
      await dds[dds.length - 1].click();
      await browser.pause(1200);
      await snap('31-collectors-open');
      await driver.back();
      await browser.pause(800);
    });

    await step('frequency', async () => {
      const weekly = await scrollTo('Weekly');
      await weekly.click();
      await browser.pause(1200);
      await snap('40-frequency-open');
      await driver.back();
      await browser.pause(800);
    });

    await step('date', async () => {
      const date = await $('android=new UiSelector().descriptionMatches("\\\\d{2}/\\\\d{2}/\\\\d{4}")');
      await date.click();
      await browser.pause(1200);
      await snap('50-date-open');
      await driver.back();
      await browser.pause(800);
    });

    await step('bottom', async () => {
      await scrollTo('Duration');
      await snap('60-bottom');
    });
  });
});
