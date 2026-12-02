// Page Object for the Team tab ("Team Progress").
//
// Two tabs: "Activity" (Track Weekly Activity with ‹ week ›, OVERDUE /
// PENDING / COMPLETED cards, Overview: This week / This month / 3 Months,
// Team Activity list) and "Manage" (TOTAL MEMBERS, All Members with Filter /
// Sort by, one row per member: name, Sites count or "None", last visit date).
// The ⚙️ icon (top right) is shown only to users allowed to manage the team
// (collector-admin); it opens a sheet with "Remove Members".
import HomePage from './home.page.js';
import { byDesc, scrollIntoView } from '../support/ui.js';

class TeamPage {
  // Opens Team and waits until it has LOADED: while loading, the header
  // shows a placeholder ⚙️ for everyone and no tabs.
  //
  // Seen 2026-11-30: SOMETIMES the screen stays on its loading spinner (it
  // never loads, even after 90 s), other times it loads in 2 s. Leaving the
  // tab and coming back gets it going, so try up to 3 times and log every
  // time it was stuck (evidence for the developers).
  async open() {
    const loaded = () => $('android=new UiSelector().descriptionContains("Tab 1 of 2")');
    for (let attempt = 1; attempt <= 4; attempt++) {
      await HomePage.teamTab.click();
      await byDesc('Team Progress').waitForExist({ timeout: 20000, timeoutMsg: 'Team did not open' });
      const ok = await loaded().waitForExist({ timeout: 20000 }).then(() => true, () => false);
      if (ok) {
        if (attempt > 1) console.log(`[team] loaded on attempt ${attempt} (was stuck on the spinner before)`);
        await browser.pause(1500);
        return;
      }
      console.log(`[team] STUCK on the loading spinner (attempt ${attempt}) - leaving the tab and coming back`);
      await browser.saveScreenshot(`./screenshots/team-stuck-${attempt}.png`);
      await HomePage.homeTab.click();
      await browser.pause(3000);
    }
    throw new Error('Team stayed on the loading spinner after 4 attempts');
  }

  // TOTAL MEMBERS (staging APK: one merged label/hint
  // "6 | TOTAL MEMBERS | All Members | Search | ...").
  async totalMembers() {
    for (const attr of ['content-desc', 'hint']) {
      for (const e of await $$(`//*[contains(@${attr},"TOTAL MEMBERS")]`)) {
        const v = (await e.getAttribute(attr)) || '';
        const m = v.match(/(\d+)\s*\n?\s*TOTAL MEMBERS/);
        if (m) return Number(m[1]);
      }
    }
    return this.numberFor('TOTAL MEMBERS');
  }

  // Member rows on Manage (staging APK): "EC\nE2E Collector\n5\n--" =
  // initials, full name, site count, last visit; a member with 0 sites has a
  // separate "None" chip and no count. Scrolls through the list.
  async members() {
    const found = new Map();
    const { height } = await driver.getWindowSize();
    for (let i = 0; i < 10; i++) {
      for (const e of await $$('//*[contains(@content-desc," ")]')) {
        const d = (await e.getAttribute('content-desc').catch(() => '')) || '';
        const parts = d.split('\n').map((s) => s.trim());
        if (parts.length < 3 || !/^[A-Z]{1,3}$/.test(parts[0])) continue;
        const [, name, ...rest] = parts;
        const sites = rest.length >= 2 && /^\d+$/.test(rest[0]) ? Number(rest[0]) : 0;
        const date = rest[rest.length - 1];
        found.set(name, { name, sites, date });
      }
      const before = await driver.getPageSource();
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.4), width: 30, height: Math.round(height * 0.4), direction: 'down', percent: 0.8 });
      await browser.pause(500);
      if ((await driver.getPageSource()) === before) break;
    }
    return [...found.values()];
  }

  // Remove mode checkboxes: the first one is "select all" in the header row.
  async memberCheckboxes() {
    const boxes = await $$('//android.widget.CheckBox');
    return boxes.slice(1);
  }

  // The "N Selected" bar above the list: 🗑 (delete) at ~79% of the width,
  // ✕ (close) at ~90%, on the bar's line. Scrolls back up to it first (it is
  // above the member rows). `which`: 'delete' | 'close'.
  async tapSelectionBar(which) {
    const { height, width } = await driver.getWindowSize();
    const bar = () => $('android=new UiSelector().descriptionContains("Selected")');
    for (let i = 0; i < 6 && !(await bar().isExisting()); i++) {
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.5), direction: 'up', percent: 1 });
      await browser.pause(400);
    }
    await bar().waitForExist({ timeout: 5000, timeoutMsg: 'No "N Selected" bar - nothing was selected' });
    const { y } = await bar().getLocation();
    const h = (await bar().getSize()).height;
    const x = which === 'delete' ? Math.round(width * 0.786) : Math.round(width * 0.902);
    await driver.execute('mobile: clickGesture', { x, y: Math.round(y + h / 2) });
    await browser.pause(800);
  }

  // Tick the Remove-mode checkbox on a member's row. The checkboxes are not
  // exposed as separate elements, so tap the box's position: left edge of
  // the row (x ≈ 10% of the width), on the row's middle line.
  async tickMember(name) {
    const { scrollIntoView } = await import('../support/ui.js');
    const row = await scrollIntoView(
      async () => (await $$(`android=new UiSelector().descriptionContains("${name}")`))[0] ?? $('~__none__'),
      { label: `member row "${name}"` }
    );
    const { y } = await row.getLocation();
    const { height } = await row.getSize();
    const { width } = await driver.getWindowSize();
    await driver.execute('mobile: clickGesture', { x: Math.round(width * 0.097), y: Math.round(y + height / 2) });
    await browser.pause(800);
  }

  // "Activity" or "Manage". Tab labels are "Activity\nTab 1 of 2".
  async tab(name) {
    await $(`//*[starts-with(@content-desc,"${name}") and contains(@content-desc,"Tab ")]`).click();
    await browser.pause(1500);
  }

  // The ⚙️ settings icon in the header (unlabeled clickable, top right).
  async settingsIcon() {
    const { width, height } = await driver.getWindowSize();
    for (const c of await $$('//*[@clickable="true"]')) {
      const p = await c.getLocation().catch(() => null);
      const d = await c.getAttribute('content-desc').catch(() => '');
      if (p && p.y < height * 0.1 && p.x > width * 0.75 && (!d || d === 'null')) return c;
    }
    return null;
  }

  // The number shown next to a label like "TOTAL MEMBERS", "OVERDUE".
  // Cards are built as  <number> above/beside <LABEL>; read the nearest
  // all-digits label.
  async numberFor(label) {
    const l = await scrollIntoView(() => byDesc(label), { label: `"${label}"` });
    const { x, y } = await l.getLocation();
    let best;
    let bestD = Infinity;
    for (const e of await $$('//*[@content-desc]')) {
      const d = await e.getAttribute('content-desc').catch(() => '');
      if (!/^\d+$/.test(d)) continue;
      const p = await e.getLocation().catch(() => null);
      if (!p) continue;
      const dist = Math.abs(p.y - y) + Math.abs(p.x - x) / 3;
      if (dist < bestD && dist < 300) {
        best = Number(d);
        bestD = dist;
      }
    }
    if (best === undefined) {
      // the number and label can be merged into one label: "6\nTOTAL MEMBERS"
      const merged = await $$(`android=new UiSelector().descriptionContains("${label}")`);
      for (const m of merged) {
        const n = ((await m.getAttribute('content-desc')) || '').match(/(\d+)/);
        if (n) return Number(n[1]);
      }
      throw new Error(`No number next to "${label}"`);
    }
    return best;
  }

  // Every member row on Manage, as the raw labels (scrolls to the end).
  async memberRows() {
    const rows = new Map();
    const { height } = await driver.getWindowSize();
    for (let i = 0; i < 12; i++) {
      for (const e of await $$('//*[@content-desc]')) {
        const d = await e.getAttribute('content-desc').catch(() => '');
        const p = await e.getLocation().catch(() => null);
        if (d && p && p.y > height * 0.3 && p.y < height * 0.9) rows.set(`${d}@${Math.round(p.y / 10)}`, d);
      }
      const before = await driver.getPageSource();
      await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.4), width: 30, height: Math.round(height * 0.4), direction: 'down', percent: 0.8 });
      await browser.pause(500);
      if ((await driver.getPageSource()) === before) break;
    }
    return [...rows.values()];
  }
}

export default new TeamPage();
