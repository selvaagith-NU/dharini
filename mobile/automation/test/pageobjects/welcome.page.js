import { dismissSystemDialogs } from '../support/app.js';

// How long the first sync may take. It caches every state's district list,
// which on a freshly booted (or CI) emulator can take well over a minute.
const SYNC_TIMEOUT = 150000;

// Page Object for the "Welcome to <project>" screen shown the first time a
// newly invited user signs in ("You've been invited as collector").
class WelcomePage {
  get welcomeText() {
    return $('~Welcome to ');
  }
  get invitedAsText() {
    return $("~You've been invited as");
  }
  get roleText() {
    return $('~collector');
  }
  // The role line under "You've been invited as", e.g. 'collector-admin'.
  role(name) {
    return $(`~${name}`);
  }
  get projectDetailsHeading() {
    return $('~Project Details');
  }
  get getStartedButton() {
    return $('~Get Started');
  }

  // The app syncs data when this screen opens and keeps "Get Started" DISABLED
  // until that finishes (a tap before then does nothing). So wait until the
  // button is enabled, then tap it. While waiting, clear any Android
  // "isn't responding" dialog that pops up over the screen.
  async tapGetStarted() {
    await browser.waitUntil(
      async () => {
        await dismissSystemDialogs();
        const button = await this.getStartedButton;
        return (await button.isExisting()) && (await button.isEnabled());
      },
      {
        timeout: SYNC_TIMEOUT,
        interval: 1000,
        timeoutMsg: `"Get Started" stayed disabled for ${SYNC_TIMEOUT / 1000}s - the app may still be syncing`,
      }
    );
    await this.getStartedButton.click();
  }

  // The project name is the screen's big title (an exact match on its label).
  projectName(name) {
    return $(`~${name}`);
  }
}

export default new WelcomePage();
