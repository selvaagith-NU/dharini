// Page Object for the Profile tab, Edit Profile and Change Language.
//
// Profile shows (staging APK, seen 2026-11-30): name, role, WORKSPACE,
// PROJECT, PHONE NUMBER ("—" when there is none), EMAIL-ID, then "Change
// Language", "Switch Project" and "Logout". The ✏️ icon (top right) opens Edit Profile, where only First and
// Last Name can be changed (Organization and Phone are read-only).
import HomePage from './home.page.js';
import { scrollIntoView, byDesc, closeKeyboard, controlBelow } from '../support/ui.js';

class ProfilePage {
  get logoutButton() {
    return byDesc('Logout');
  }

  async open() {
    await HomePage.profileTab.click();
    await byDesc('EMAIL-ID').waitForExist({ timeout: 15000, timeoutMsg: 'Profile did not open' });
    await browser.pause(1500); // data loads after the screen opens
  }

  // The text shown under a heading such as 'PHONE NUMBER' or 'EMAIL-ID'.
  async valueUnder(heading) {
    const h = await scrollIntoView(() => byDesc(heading), { label: `"${heading}"` });
    const hy = (await h.getLocation()).y;
    let best = null;
    let bestY = Infinity;
    for (const e of await $$('//*[@content-desc]')) {
      const d = await e.getAttribute('content-desc').catch(() => '');
      const p = await e.getLocation().catch(() => null);
      if (!d) continue;
      if (p && p.y > hy && p.y < bestY && d !== heading) {
        best = d;
        bestY = p.y;
      }
    }
    return best;
  }

  // Is any label on the Profile screen exactly / partly this text?
  async shows(text) {
    return (await $$(`android=new UiSelector().descriptionContains("${text}")`)).length > 0;
  }

  // The header bar is ONE tappable element (its title as the label); the ✏️
  // (right) and ← (left) inside it are not exposed separately, so tap their
  // positions on the header.
  async tapHeader(title, side /* 'left' | 'right' */) {
    const { width } = await driver.getWindowSize();
    const header = await byDesc(title);
    const { y } = await header.getLocation();
    const { height } = await header.getSize();
    const x = side === 'right' ? Math.round(width * 0.94) : Math.round(width * 0.06);
    await driver.execute('mobile: clickGesture', { x, y: Math.round(y + height / 2) });
    await browser.pause(1200);
  }

  // ✏️ in the Profile header -> Edit Profile.
  async openEdit() {
    await this.tapHeader('Profile', 'right');
    await byDesc('Edit Profile').waitForExist({ timeout: 10000, timeoutMsg: 'The ✏️ on the Profile header did not open Edit Profile' });
    await browser.pause(800);
  }

  // ← on a screen opened from Profile (Change Language, Edit Profile).
  async back(title) {
    const arrows = await $$('~Back');
    if (arrows.length) await arrows[0].click();
    else await this.tapHeader(title, 'left');
    await browser.pause(1000);
  }

  // The input under a label on Edit Profile ('First Name', 'Last Name',
  // 'Organization Name', 'Phone Number').
  async editField(label) {
    await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
    return controlBelow(label);
  }

  async setEditField(label, value) {
    const input = await this.editField(label);
    await input.click();
    await input.clearValue();
    if (value !== '') await input.addValue(value);
    await closeKeyboard();
  }

  async saveEdit() {
    await closeKeyboard();
    await byDesc('Save Changes').click();
  }

  async cancelEdit() {
    await closeKeyboard();
    await byDesc('Cancel').click();
  }

  // Profile tab -> Logout. The app logs out straight away (no confirmation)
  // and shows the Login screen.
  // The Profile screen loads its data after opening; a tap before it settles
  // can be lost. So wait a moment, tap, and tap once more if the Login screen
  // has not appeared within a few seconds.
  async logout() {
    await HomePage.profileTab.click();
    await browser.pause(1500);
    const sendOtp = $('~Send OTP');
    for (let attempt = 1; attempt <= 2; attempt++) {
      const btn = await scrollIntoView(() => this.logoutButton, { label: 'the "Logout" button' });
      await btn.click();
      const loggedOut = await sendOtp.waitForDisplayed({ timeout: 8000 }).then(
        () => true,
        () => false
      );
      if (loggedOut) return;
    }
    throw new Error('Tapped "Logout" twice but the Login screen did not appear');
  }
}

export default new ProfilePage();
