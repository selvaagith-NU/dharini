// Page Object for the "Enter Verification Code" screen.
import { closeKeyboard } from '../support/ui.js';

export const OTP_MESSAGES = {
  invalid: 'Invalid OTP. Please try again.', // the app shows this for EVERY code error
  expired: 'OTP Expired', // login path (backend otp.service.ts); signup uses 'OTP expired'
  tooMany: 'Too many incorrect OTP attempts',
  resent: 'OTP sent successfully',
};

const BOX_SELECTOR = 'android=new UiSelector().className("android.widget.EditText")';

class OtpPage {
  get heading() {
    return $('~Enter Verification Code');
  }
  get resendLink() {
    return $('~Resend OTP');
  }
  get changeEmailLink() {
    return $('~Change email');
  }
  get loginButton() {
    return $('~Log in');
  }
  get changeNumberLink() {
    return $('~Change number');
  }

  // Any message on screen containing `text` (red error pop-ups, toasts).
  message(text) {
    return $(`android=new UiSelector().descriptionContains("${text}")`);
  }

  // Empty all six boxes: focus the last box and press Backspace (the app
  // moves focus back one box per press). KEYCODE_DEL = 67.
  async clearCode() {
    const boxes = await $$(BOX_SELECTOR);
    if (!boxes.length) return;
    await boxes[boxes.length - 1].click();
    for (let i = 0; i < 8; i++) await driver.execute('mobile: pressKey', { keycode: 67 });
    await browser.pause(300);
  }

  // The six code boxes: each is its own EditText that accepts ONE character.
  get digitBoxes() {
    return $$(BOX_SELECTOR);
  }

  // Type the code like a real user: focus the first box, then press the digit
  // KEYS. The app moves focus to the next box after each digit.
  //
  // We do NOT use setValue() here. It sets the text directly, and this Flutter
  // widget ignores that (the boxes stayed empty). Key presses go through the
  // same path as the on-screen keyboard.
  async enterCode(code) {
    if (!/^\d+$/.test(String(code))) {
      throw new Error('The code must contain digits only');
    }
    const all = await $$(BOX_SELECTOR); // count first: indexing an empty result throws "Index out of bounds!"
    if (!all.length) throw new Error('Could not find the code boxes');
    const firstBox = all[0];
    await firstBox.click();

    // Pressing a key before the keyboard is up loses it (the first digit went
    // missing in practice), so wait for the keyboard first.
    await browser.waitUntil(async () => driver.isKeyboardShown(), {
      timeout: 5000,
      interval: 200,
      timeoutMsg: 'The keyboard did not appear after tapping the first code box',
    });
    await browser.pause(300);

    for (const digit of String(code)) {
      // Android key codes: KEYCODE_0 = 7 ... KEYCODE_9 = 16
      await driver.execute('mobile: pressKey', { keycode: 7 + Number(digit) });
    }
  }

  // What the boxes currently contain, e.g. "23456" - handy in error messages.
  async readCode() {
    const boxes = await $$(BOX_SELECTOR);
    let typed = '';
    for (const box of boxes) {
      typed += await box.getText();
    }
    return typed;
  }

  // Type the code and make sure it gets submitted.
  // The app submits BY ITSELF after the 6th digit, so we first give it a moment;
  // only if the verification screen is still showing do we tap "Log in".
  async enterCodeAndSubmit(code) {
    await this.enterCode(code);

    // 10 s, not 4: on a slow emulator (CI, or a busy Mac) the app needs longer to submit by itself. With 4 s the test
    // decided "not submitted", read the half-gone boxes as "" and typed again into a screen that had already moved on
    // (7 Dec 2026: "Index out of bounds" in the login of every spec).
    const onCodeScreen = async () => (await this.heading.isDisplayed().catch(() => false)) && (await $$(BOX_SELECTOR)).length > 0;
    const autoSubmitted = await browser
      .waitUntil(async () => !(await onCodeScreen()), { timeout: 10000, interval: 250 })
      .then(
        () => true,
        () => false
      );

    if (!autoSubmitted) {
      // Still on the code screen. A digit can be lost if the emulator is
      // slow; like a person would, clear the boxes and type the code once more.
      let typed = await this.readCode();
      // the screen may have moved on while the boxes were read: then the code WAS accepted - nothing to retype
      if (!(await onCodeScreen())) return;
      if (typed !== String(code)) {
        console.log(`[otp] boxes contain "${typed}" - retyping the code once`);
        await this.clearCode();
        await this.enterCode(code);
        const resubmitted = await browser
          .waitUntil(async () => !(await onCodeScreen()), { timeout: 10000, interval: 250 })
          .then(
            () => true,
            () => false
          );
        if (resubmitted) return;
        typed = await this.readCode();
        if (!(await onCodeScreen())) return;
      }
      if (typed !== String(code)) {
        throw new Error(`The code was not typed correctly: expected "${code}" but the boxes contain "${typed}"`);
      }
      await this.hideKeyboardIfShown();
      await this.loginButton.click();
    }
  }

  async hideKeyboardIfShown() {
    await closeKeyboard();
  }
}

export default new OtpPage();
