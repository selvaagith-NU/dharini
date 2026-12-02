// Page Object for the Sites tab ("Assigned Sites").
import { byDesc, scrollIntoView, rectOf } from '../support/ui.js';
import HomePage from './home.page.js';
import { APP_ID } from '../support/app.js';

class SitesPage {
  get heading() {
    return byDesc('Assigned Sites');
  }
  get totalSitesLabel() {
    return byDesc('TOTAL SITES');
  }
  get createSiteButton() {
    return $('//*[@content-desc="Create Site" and @clickable="true"]');
  }
  get allSitesHeading() {
    return byDesc('All Sites');
  }

  // The big number above "TOTAL SITES".
  // Waits for the screen to load first (the number appears with the label).
  async totalSites() {
    const label = await this.totalSitesLabel;
    await label.waitForDisplayed({ timeout: 20000 });
    const { y } = await rectOf(label);
    const labelled = await $$('//*[@content-desc]');
    for (const el of labelled) {
      const text = await el.getAttribute('content-desc');
      if (/^\d+$/.test(text) && (await rectOf(el)).y < y) return Number(text);
    }
    throw new Error('Could not read the TOTAL SITES number');
  }

  // A site card in the "All Sites" list. Its label contains the site name.
  siteCard(name) {
    return $(`android=new UiSelector().descriptionContains("${name}")`);
  }

  // The site's NAME line (exact label), at the top of its card.
  siteTitle(name) {
    return byDesc(name);
  }

  // Open a site by tapping its name. NOT the middle of the card: the card has
  // a map in the middle, and the map swallows taps.
  //
  // The list is newest first, but the app shows the list it loaded earlier
  // (offline-first) and refreshes it in the background: a site made seconds
  // ago through the API can be missing at first. So: look near the top; if it
  // is not there, leave the tab and come back (round 2), then reopen the app
  // (round 3), then search the whole list.
  async openSite(name) {
    const find = async () =>
      (await $$(`android=new UiSelector().descriptionContains("${name}")`)).length > 0
        ? ((await this.siteTitle(name).isExisting()) ? this.siteTitle(name) : (await $$(`android=new UiSelector().descriptionContains("${name}")`))[0])
        : $('~__none__');
    let title;
    for (let round = 0; round < 4 && !title; round++) {
      if (round === 1) {
        console.log(`[sites] "${name}" not in the list yet - leaving the tab and coming back`);
        await HomePage.homeTab.click();
        await browser.pause(6000);
        await HomePage.sitesTab.click();
        await browser.pause(3000);
      } else if (round === 2) {
        console.log(`[sites] "${name}" still missing - reopening the app`);
        await driver.terminateApp(APP_ID);
        await browser.pause(1500);
        await driver.activateApp(APP_ID);
        if (await byDesc('Select a project').waitForExist({ timeout: 4000 }).then(() => true, () => false)) {
          await (await $$('android=new UiSelector().descriptionContains("E2E-001")'))[0].click();
          await browser.pause(2000);
        }
        await HomePage.sitesTab.waitForDisplayed({ timeout: 30000 });
        await HomePage.sitesTab.click();
        await browser.pause(4000);
      }
      title = await scrollIntoView(find, { label: `site "${name}"`, maxSwipes: round < 3 ? 4 : 25 }).catch(() => null);
    }
    if (!title) throw new Error(`Site "${name}" is not in the Sites list (after refreshing and reopening the app)`);
    const { x, y, height } = await rectOf(title);
    await driver.execute('mobile: clickGesture', { x: x + 40, y: y + Math.min(30, Math.round(height / 4)) });
  }
}

export default new SitesPage();
