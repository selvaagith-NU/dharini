import LoginPage, { LOGIN_MESSAGES as M } from '../pageobjects/login.page.js';
import OtpPage, { OTP_MESSAGES as O } from '../pageobjects/otp.page.js';
import WelcomePage from '../pageobjects/welcome.page.js';
import { resetApp } from '../support/app.js';
import { clearOtpLock, waitForFreshRateLimitWindow, isLocalBackend } from '../support/backend.js';

// Login - NEGATIVE cases. Every test starts from a fresh app (login screen).
// Expected messages come from the app (ValidationHelper) and the API.
const USER = 'e2e-collector3@example.com';
const LOCKOUT_USER = 'e2e-lockout@example.com'; // only used by the lockout test

async function expectLoginMessage(text) {
  await expect(LoginPage.message(text)).toBeExisting({ wait: 8000 });
  await expect(LoginPage.sendOtpButton).toBeDisplayed(); // still on Login
  await expect(OtpPage.heading).not.toBeExisting();
}

describe('Login - negative cases', () => {
  beforeEach(async () => {
    await resetApp();
    await expect(LoginPage.sendOtpButton).toBeDisplayed({ wait: 30000 });
  });

  // ---------- Email ----------

  it('empty email: "Email is required"', async () => {
    await LoginPage.typeIdentifier('Email', '');
    await LoginPage.tapSendOtp();
    await expectLoginMessage(M.emailRequired);
  });

  for (const bad of ['plainaddress', 'user@', 'user@domain', '@domain.com', 'user name@example.com']) {
    it(`badly formatted email "${bad}": "Enter a valid email"`, async () => {
      await LoginPage.typeIdentifier('Email', bad);
      await LoginPage.tapSendOtp();
      await expectLoginMessage(M.emailInvalid);
    });
  }

  it('email that is not registered: "User not found"', async () => {
    await LoginPage.requestOtpWithEmail('nobody-registered@example.com');
    await expectLoginMessage(M.userNotFound);
  });

  // ---------- Phone ----------

  it('empty phone: "Phone number is required"', async () => {
    await LoginPage.typeIdentifier('Phone', '');
    await LoginPage.tapSendOtp();
    await expectLoginMessage(M.phoneRequired);
  });

  for (const bad of ['98765', '5123456789', '0000000000']) {
    it(`invalid phone "${bad}": "Enter a valid 10-digit phone number"`, async () => {
      await LoginPage.typeIdentifier('Phone', bad);
      await LoginPage.tapSendOtp();
      await expectLoginMessage(M.phoneInvalid);
    });
  }

  it('phone number that is not registered: "User not found"', async () => {
    await LoginPage.requestOtpWithPhone('9111111111');
    await expectLoginMessage(M.userNotFound);
  });

  // ---------- Code ----------

  it('wrong code is refused: the user stays on the code screen and is not logged in', async () => {
    await LoginPage.requestOtpWithEmail(USER);
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await OtpPage.enterCode('111111'); // submits by itself after the 6th digit
    await browser.pause(5000);
    await expect(OtpPage.heading).toBeDisplayed();
    await expect(WelcomePage.getStartedButton).not.toBeExisting();
  });

  // The red bar sits at the BOTTOM of the screen; on the emulator the keyboard
  // stays open and covers it, so close the keyboard first (on a real phone the
  // keyboard closes and the bar is visible - checked on a device 2026-11-26).
  // NOTE: the app shows this same text for EVERY code error (wrong, expired,
  // locked, rate-limited) - see COVERAGE.md finding F14.
  it('wrong code shows "Invalid OTP. Please try again."', async () => {
    await LoginPage.requestOtpWithEmail(USER);
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await OtpPage.enterCode('111111');
    await OtpPage.hideKeyboardIfShown();
    await expect(OtpPage.message(O.invalid)).toBeExisting({ wait: 8000 });
  });

  it('after a wrong code, the right code still logs in', async () => {
    await LoginPage.requestOtpWithEmail(USER);
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await OtpPage.enterCode('111111');
    await browser.pause(3000);
    await OtpPage.clearCode();
    await OtpPage.enterCodeAndSubmit(process.env.TEST_OTP);
    await expect(WelcomePage.getStartedButton).toBeDisplayed({ wait: 30000 });
  });

  it('only 5 digits: the code is not submitted and the user stays on the code screen', async () => {
    await LoginPage.requestOtpWithEmail(USER);
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    await OtpPage.enterCode('12345');
    await OtpPage.hideKeyboardIfShown();
    await OtpPage.loginButton.click(); // disabled until 6 digits: nothing should happen
    await browser.pause(3000);
    await expect(OtpPage.heading).toBeDisplayed();
    await expect(WelcomePage.getStartedButton).not.toBeExisting();
  });

  // After 5 wrong codes the server locks the email for 15 minutes; even the
  // right code is refused. (The app shows no message for it - same bug as
  // "wrong code shows the message" above - so this checks the BEHAVIOUR.)
  it('5 wrong codes lock the account: even the right code is then refused', async function () {
    if (!isLocalBackend) this.skip(); // needs the local backend to undo the lock
    clearOtpLock(LOCKOUT_USER);
    await waitForFreshRateLimitWindow(); // 1 code request + 6 tries must fit in one minute

    await LoginPage.requestOtpWithEmail(LOCKOUT_USER);
    await expect(OtpPage.heading).toBeDisplayed({ wait: 15000 });
    for (let attempt = 1; attempt <= 5; attempt++) {
      await OtpPage.enterCode('111111');
      await browser.pause(3000); // let the server answer before the next try
      await OtpPage.clearCode();
    }

    // 6th try with the CORRECT code: still refused.
    await OtpPage.enterCode(process.env.TEST_OTP);
    await browser.pause(6000);
    await expect(OtpPage.heading).toBeDisplayed();
    await expect(WelcomePage.getStartedButton).not.toBeExisting();
  });

  after(() => {
    if (isLocalBackend) clearOtpLock(LOCKOUT_USER);
  });
});
