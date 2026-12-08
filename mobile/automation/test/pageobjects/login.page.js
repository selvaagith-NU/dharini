// Page Object for the Login screen.
// All locators for this screen live here, so if the app changes a label
// we fix it in ONE place instead of in every test.
import { closeKeyboard } from '../support/ui.js';

// Messages the login screen shows (from the app's validation and the API).
export const LOGIN_MESSAGES = {
  emailRequired: 'Email is required',
  emailInvalid: 'Enter a valid email',
  phoneRequired: 'Phone number is required',
  phoneInvalid: 'Enter a valid 10-digit phone number',
  userNotFound: 'User not found',
};

class LoginPage {
  // '~' means "find by accessibility id" (Flutter exposes visible text this way)
  get title() {
    return $('~Login');
  }
  // NOTE: on the Email tab the text "Email" appears twice (the tab, then the
  // field label). $('~Email') returns the FIRST match, which is the tab.
  get emailTab() {
    return $('~Email');
  }
  get phoneTab() {
    return $('~Phone');
  }
  get helperText() {
    return $('~We will send an automated code here');
  }
  get sendOtpButton() {
    return $('~Send OTP');
  }

  // The phone / email input has no label of its own, so we find it by class.
  // Works while it is the only input on the screen. Ask the Flutter team for
  // a Semantics identifier to make this sturdier.
  get textInput() {
    return $('android=new UiSelector().className("android.widget.EditText")');
  }
  get phoneInput() {
    return this.textInput;
  }
  get emailInput() {
    return this.textInput;
  }

  // Any message on screen containing `text` (red error pop-ups, toasts).
  message(text) {
    return $(`android=new UiSelector().descriptionContains("${text}")`);
  }

  async enterPhone(number) {
    await this.phoneInput.click();
    await this.phoneInput.setValue(number);
  }

  // Pick a tab and type into the field, WITHOUT asking for a code.
  async typeIdentifier(tab /* 'Email' | 'Phone' */, value) {
    // Right after the app starts, its own "am I logged in?" check (GET /users/profile -> 401) redraws the Login screen
    // and WIPES what was typed. On the slow CI phone the test typed inside that window, tapped Send OTP on an empty
    // field and the code screen never came (7 Dec 2026, run #15 shard 5: screenshot = Login with an empty Email field).
    // So: check the field is not EMPTY after typing, and type again if it is. Only "empty" counts (blank, or just the
    // grey placeholder): some tests type values the app changes on purpose (upper case, leading 0, 11 digits, spaces).
    for (let attempt = 1; attempt <= 3; attempt++) {
      await (tab === 'Phone' ? this.phoneTab : this.emailTab).click();
      await this.textInput.click();
      await this.textInput.clearValue();
      if (value === '') break;
      await this.textInput.setValue(value);
      await browser.pause(800); // a redraw that wipes the field happens within this moment
      const shown = String((await this.textInput.getText().catch(() => '')) || '').trim();
      const placeholder = String((await this.textInput.getAttribute('hint').catch(() => '')) || '').trim();
      if (shown !== '' && shown !== placeholder) break;
      console.log(`[login] the ${tab} field shows "${shown}" instead of "${value}" - typing again (${attempt} of 3)`);
      await browser.pause(1500);
    }
    await closeKeyboard(); // the keyboard covers the Send OTP button
  }

  async tapSendOtp() {
    await closeKeyboard();
    await this.sendOtpButton.click();
  }

  // Switch to the Email tab, type the address, and ask for a code.
  async requestOtpWithEmail(email) {
    await this.typeIdentifier('Email', email);
    await this.tapSendOtp();
  }

  // Switch to the Phone tab, type the number, and ask for a code.
  async requestOtpWithPhone(number) {
    await this.typeIdentifier('Phone', number);
    await this.tapSendOtp();
  }

  // Kept for older tests; same as closeKeyboard().
  async hideKeyboardIfShown() {
    await closeKeyboard();
  }
}

export default new LoginPage();
