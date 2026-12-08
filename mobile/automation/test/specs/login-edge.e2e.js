import LoginPage, { LOGIN_MESSAGES as M } from '../pageobjects/login.page.js';
import OtpPage, { OTP_MESSAGES as O } from '../pageobjects/otp.page.js';
import WelcomePage from '../pageobjects/welcome.page.js';
import HomePage from '../pageobjects/home.page.js';
import ProfilePage from '../pageobjects/profile.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';

// Login - more POSITIVE and EDGE cases. Every test starts from a fresh app.
const OTP = () => process.env.TEST_OTP;
const PHONE_USER = '9000000001'; // e2e-phone@example.com (see seed.mjs)

describe('Login - positive and edge cases', () => {
  beforeEach(async () => {
    await resetApp();
    await expect(LoginPage.sendOtpButton).toBeDisplayed({ wait: 30000 });
  });

  // ---------- Positive ----------

  it('PHONE login works end to end: number -> code -> Welcome -> Home', async () => {
    await LoginPage.requestOtpWithPhone(PHONE_USER);
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await expect(OtpPage.message('sent to your number')).toBeExisting();
    await expect(OtpPage.changeNumberLink).toBeDisplayed();
    await OtpPage.enterCodeAndSubmit(OTP());
    await WelcomePage.tapGetStarted();
    await expect(HomePage.homeTab).toBeDisplayed({ wait: 30000 });
  });

  it('"Resend OTP" sends a new code: "OTP sent successfully"', async () => {
    await LoginPage.requestOtpWithEmail('e2e-collector3@example.com');
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await OtpPage.hideKeyboardIfShown();
    await OtpPage.resendLink.click();
    await expect(OtpPage.message(O.resent)).toBeExisting({ wait: 10000 });
  });

  it('"Change email" goes back to the Login screen', async () => {
    await LoginPage.requestOtpWithEmail('e2e-collector3@example.com');
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await OtpPage.hideKeyboardIfShown();
    await OtpPage.changeEmailLink.click();
    await expect(LoginPage.sendOtpButton).toBeDisplayed({ wait: 10000 });
    await expect(OtpPage.heading).not.toBeExisting();
  });

  it('Logout returns to Login, and another user can then log in', async () => {
    await loginAs({ email: 'e2e-collector3@example.com', otp: OTP(), projectCode: 'E2E-001' });
    await ProfilePage.logout();
    await expect(LoginPage.sendOtpButton).toBeDisplayed({ wait: 20000 });

    await loginAs({ email: 'e2e-collector2@example.com', otp: OTP(), projectCode: 'E2E-001' });
    await expect(HomePage.homeTab).toBeDisplayed();
  });

  // ---------- Edge ----------

  it('email in CAPITAL letters is accepted (emails are not case-sensitive)', async () => {
    await LoginPage.requestOtpWithEmail('E2E-COLLECTOR3@EXAMPLE.COM');
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await OtpPage.enterCodeAndSubmit(OTP());
    await expect(WelcomePage.getStartedButton).toBeDisplayed({ wait: 30000 });
  });

  // FINDING (low): today the app says "Enter a valid email" - it does not trim
  // spaces. Red until the team decides to trim (common for pasted emails).
  it('KNOWN BUG F16: email with spaces before/after (e.g. pasted) is accepted', async () => {
    await LoginPage.requestOtpWithEmail('  e2e-collector3@example.com  ');
    await expect(LoginPage.message(M.emailInvalid)).not.toBeExisting({ wait: 3000 });
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
  });

  // The app's own rule accepts a leading 0 (^0?[6-9]\d{9}$), so a user may
  // type 09000000001. That should log in the same user as 9000000001.
  // KNOWN BUG (found 2026-11-26): the server answers "User not found" - the
  // app sends the 0 and the server does not match it. Red until fixed.
  it('KNOWN BUG F15: phone with a leading 0 (09000000001) logs in the same user', async () => {
    await LoginPage.requestOtpWithPhone(`0${PHONE_USER}`);
    await expect(LoginPage.message(M.userNotFound)).not.toBeExisting({ wait: 5000 });
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
  });

  it('11-digit phone number is refused (or cut to 10 digits)', async () => {
    await LoginPage.typeIdentifier('Phone', '98765432101');
    const typed = await LoginPage.textInput.getText();
    await LoginPage.tapSendOtp();
    if (typed.replace(/\D/g, '').length > 10) {
      await expect(LoginPage.message(M.phoneInvalid)).toBeExisting({ wait: 8000 });
    }
    await expect(OtpPage.heading).not.toBeExisting();
  });

  it('switching from Email to Phone clears what was typed', async () => {
    await LoginPage.typeIdentifier('Email', 'half-typed@exa');
    await LoginPage.phoneTab.click();
    const text = await LoginPage.textInput.getText();
    expect(text.includes('half-typed')).toBe(false);
  });

  // Slow (a little over 3 minutes): the code is valid for 3 minutes.
  // The server answers "OTP Expired"; the app shows no message for it (same
  // bug as the wrong-code message), so this checks the user is NOT let in.
  it('a code used after 3 minutes is refused (not logged in)', async () => {
    await LoginPage.requestOtpWithEmail('e2e-collector3@example.com');
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await browser.pause(3 * 60 * 1000 + 15000);
    await OtpPage.enterCode(OTP());
    await browser.pause(6000);
    await expect(OtpPage.heading).toBeDisplayed();
    await expect(WelcomePage.getStartedButton).not.toBeExisting();
  });
});
