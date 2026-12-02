// Page Object for "Site Details" (tap a site in the Sites list).
import { byDesc, scrollIntoView } from '../support/ui.js';

class SiteDetailsPage {
  get title() {
    return byDesc('Site Details');
  }
  get assignedCollectorsHeading() {
    return byDesc('Assigned Collectors');
  }

  // Collectors are listed with first name + email; all seeded users share the
  // first name "E2E", so tests identify them by EMAIL.
  async expectCollectorListed(email) {
    await scrollIntoView(() => $(`android=new UiSelector().descriptionContains("${email}")`), {
      label: `collector ${email} in Assigned Collectors`,
    });
  }

  async isCollectorListed(email) {
    try {
      await this.expectCollectorListed(email);
      return true;
    } catch {
      return false;
    }
  }

  async goBack() {
    await byDesc('Back').click();
  }
}

export default new SiteDetailsPage();
