import LoginPage from '../pageobjects/login.page.js';

// First test: check the Login screen looks right.
// It never taps "Send OTP", so it creates no data on the server.
describe('Login screen', () => {
  it('shows the title and the Email / Phone tabs', async () => {
    await expect(LoginPage.title).toBeDisplayed();
    await expect(LoginPage.emailTab).toBeDisplayed();
    await expect(LoginPage.phoneTab).toBeDisplayed();
  });

  it('shows the phone number field, helper text and Send OTP button', async () => {
    await expect(LoginPage.phoneInput).toBeDisplayed();
    await expect(LoginPage.helperText).toBeDisplayed();
    await expect(LoginPage.sendOtpButton).toBeDisplayed();
  });

  it('lets the user type a phone number (without submitting)', async () => {
    await LoginPage.enterPhone('9999999999');
    // The field should now contain the digits we typed
    await expect(LoginPage.phoneInput).toHaveText(expect.stringContaining('9999999999'));
  });
});
