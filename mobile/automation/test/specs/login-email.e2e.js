import LoginPage from '../pageobjects/login.page.js';
import OtpPage from '../pageobjects/otp.page.js';
import WelcomePage from '../pageobjects/welcome.page.js';
import HomePage from '../pageobjects/home.page.js';

// Email login journey as the seeded COLLECTOR user, against the isolated
// e2e backend (fixed one-time code, see e2e-backend/).
//
// The tests below are steps of ONE journey and run in order within a single
// app session: each step starts where the previous one ended.
const PROJECT_NAME = process.env.TEST_PROJECT_NAME || 'E2E Automation Project';

describe('Email login journey', () => {
  before(() => {
    for (const key of ['TEST_EMAIL', 'TEST_OTP']) {
      if (!process.env[key]) {
        throw new Error(`${key} is not set. Fill it in mobile/automation/.env`);
      }
    }
  });

  it('step 1: asking for a code shows the verification screen with six boxes', async () => {
    await LoginPage.requestOtpWithEmail(process.env.TEST_EMAIL);

    await expect(OtpPage.heading).toBeDisplayed();
    await expect(OtpPage.resendLink).toBeDisplayed();
    await expect(OtpPage.loginButton).toBeDisplayed();
    await expect(OtpPage.changeEmailLink).toBeDisplayed();

    const boxes = await OtpPage.digitBoxes;
    expect(boxes.length).toBe(6);
  });

  it('step 2: a correct code opens the project welcome screen', async () => {
    await OtpPage.enterCodeAndSubmit(process.env.TEST_OTP);

    await expect(WelcomePage.projectName(PROJECT_NAME)).toBeDisplayed();
    await expect(WelcomePage.invitedAsText).toBeDisplayed();
    await expect(WelcomePage.roleText).toBeDisplayed();
    await expect(WelcomePage.getStartedButton).toBeDisplayed();
  });

  it('step 3: "Get Started" opens the home screen with the tab bar', async () => {
    await WelcomePage.tapGetStarted();

    await expect(HomePage.homeTab).toBeDisplayed();
    await expect(HomePage.visitsTab).toBeDisplayed();
    await expect(HomePage.sitesTab).toBeDisplayed();
    await expect(HomePage.teamTab).toBeDisplayed();
    await expect(HomePage.profileTab).toBeDisplayed();
    await expect(HomePage.addVisitButton).toBeDisplayed();
  });
});
