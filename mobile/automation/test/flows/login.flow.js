import LoginPage from '../pageobjects/login.page.js';
import OtpPage from '../pageobjects/otp.page.js';
import ProjectSelectPage from '../pageobjects/project-select.page.js';
import WelcomePage from '../pageobjects/welcome.page.js';
import HomePage from '../pageobjects/home.page.js';
import { APP_ID } from '../support/app.js';

// Logs a user in by email and brings the app to the Home screen.
//
// Login journey (the app decides which steps appear):
//   Login -> code -> [Select a project, only if the user has 2+ projects]
//         -> [Welcome / "Get Started", the first time in a project] -> Home
//
// Use this as SETUP in tests that are not about login itself (sites, visits,
// samples...). Tests about login should click through the screens one by one.
//
//   await loginAs({ email, otp, projectCode: 'E2E-001' });
//
// projectCode is required only for users with several projects. It tells the
// helper which card to tap on the selection screen.
//
// Returns which optional screens appeared, so a test can assert on them.
export async function loginAs({ email, otp, projectCode }) {
  if (!email || !otp) throw new Error('loginAs needs an email and an otp');

  // The test backend allows only 10 login calls a minute (the server's rate limiter). A fast CI emulator logs in at the start of
  // every spec and retries a failed spec at once, so it can hit the limit: the code screen then never appears. Wait out the
  // one-minute window and ask again (up to 3 tries) instead of failing the whole spec.
  for (let attempt = 1; attempt <= 3; attempt++) {
    // A failed earlier attempt (or a previous spec) can leave the app on another screen (code screen, error, blank): start the
    // app again so the Login screen is really there before typing.
    const onLogin = await LoginPage.emailTab.waitForDisplayed({ timeout: 8000 }).then(() => true, () => false);
    if (!onLogin) {
      console.log('[login] the Login screen is not showing - restarting the app');
      await driver.terminateApp(APP_ID).catch(() => {});
      await driver.activateApp(APP_ID);
    }
    await LoginPage.requestOtpWithEmail(email);
    const shown = await OtpPage.heading.waitForDisplayed({ timeout: 12000 }).then(() => true, () => false);
    if (shown) break;
    if (attempt === 3) break; // the check below reports the failure with its usual message
    console.log(`[login] the code screen did not appear (login limit?) - waiting 65 s, then asking again (try ${attempt + 1} of 3)`);
    await browser.pause(65000);
  }
  await expect(OtpPage.heading).toBeDisplayed();
  await OtpPage.enterCodeAndSubmit(otp);

  // Wait for whichever screen the app shows next.
  const next = await waitForOneOf({
    select: () => ProjectSelectPage.heading,
    welcome: () => WelcomePage.getStartedButton,
    home: () => HomePage.homeTab,
  });

  const result = { sawProjectSelection: false, sawWelcome: false };

  if (next === 'select') {
    if (!projectCode) {
      throw new Error('This user has several projects: pass projectCode (for example "E2E-001") to loginAs');
    }
    result.sawProjectSelection = true;
    await ProjectSelectPage.selectProject(projectCode);
    await expect(WelcomePage.getStartedButton).toBeDisplayed();
  }

  if (next === 'select' || next === 'welcome') {
    result.sawWelcome = true;
    await WelcomePage.tapGetStarted();
  }

  await expect(HomePage.homeTab).toBeDisplayed();
  return result;
}

// Waits until one of the named elements is on screen and returns its name.
async function waitForOneOf(candidates, timeout = 30000) {
  let found;
  await browser.waitUntil(
    async () => {
      for (const [name, getElement] of Object.entries(candidates)) {
        if (await getElement().isDisplayed()) {
          found = name;
          return true;
        }
      }
      return false;
    },
    {
      timeout,
      interval: 500,
      timeoutMsg: `None of these screens appeared within ${timeout / 1000}s: ${Object.keys(candidates).join(', ')}`,
    }
  );
  return found;
}
