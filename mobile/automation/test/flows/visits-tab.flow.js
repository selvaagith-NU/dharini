// Helpers for the Visits tab ("Your Visits"): Pending / Completed, the
// Overdue carousel (Revisit / Mark as Skipped) and the Upcoming list.
import HomePage from '../pageobjects/home.page.js';
import { byDesc } from '../support/ui.js';

// Visits tab, on "Pending" (the tab remembers the last one used).
export async function openVisitsTab() {
  await HomePage.visitsTab.click();
  await byDesc('Your Visits').waitForExist({ timeout: 15000 });
  await selectVisitsTab('Pending');
  await $('android=new UiSelector().descriptionStartsWith("Upcoming Visits")').waitForExist({ timeout: 15000, timeoutMsg: 'Pending tab did not open' });
}

// Select "Pending" or "Completed". The tab's label is "Pending\nTab 1 of 2";
// both tabs' content stays loaded off screen, so match the tab itself (not
// any text starting with the word) and check it really became selected.
export async function selectVisitsTab(name) {
  const tab = () => $(`//*[starts-with(@content-desc,"${name}") and contains(@content-desc,"Tab ")]`);
  // A heading that only the chosen tab shows. It exists in the tree for both
  // tabs (the other tab is just slid off screen), so check it is ON screen -
  // the tab's own "selected" flag proved unreliable.
  const marker = name === 'Pending' ? 'Upcoming Visits' : 'Completed Visits';
  const { width } = await driver.getWindowSize();
  const onScreen = async () => {
    for (const e of await $$(`android=new UiSelector().descriptionStartsWith("${marker}")`)) {
      const p = await e.getLocation().catch(() => null);
      if (p && p.x >= 0 && p.x < width * 0.5) return true;
    }
    return false;
  };
  for (let i = 0; i < 4; i++) {
    if (await onScreen()) return;
    await tab().click();
    await browser.pause(2000);
  }
  if (!(await onScreen())) throw new Error(`The "${name}" tab could not be selected`);
}

// y of the "Upcoming Visits" header (everything above it is the Overdue area).
export async function upcomingHeaderY() {
  const h = await $('android=new UiSelector().descriptionStartsWith("Upcoming Visits")');
  return (await h.isExisting()) ? (await h.getLocation()).y : Infinity;
}

// Expand the Upcoming Visits section if it is collapsed (no visit card under it).
export async function expandUpcoming() {
  const header = await $('android=new UiSelector().descriptionStartsWith("Upcoming Visits")');
  await header.waitForExist({ timeout: 15000 });
  const hy = (await header.getLocation()).y;
  let anyCard = false;
  for (const c of await $$('android=new UiSelector().descriptionContains("Round")')) {
    const p = await c.getLocation().catch(() => null);
    if (p && p.y > hy) anyCard = true;
  }
  if (!anyCard) {
    await header.click();
    await browser.pause(1500);
  }
}

// Visits tab -> Pending -> the site's Upcoming card -> Collection Details.
// Today's visits are listed first under Upcoming.
export async function openUpcomingCard(siteName) {
  await openVisitsTab();
  await expandUpcoming();
  const { scrollIntoView } = await import('../support/ui.js');
  const card = await scrollIntoView(
    async () => (await $$(`android=new UiSelector().descriptionStartsWith("${siteName}").clickable(true)`))[0] ?? $('~__none__'),
    { label: `upcoming card "${siteName}"`, maxSwipes: 25 }
  );
  await card.click();
  // Collection Details opens - or, when a draft exists, the "Resume Visit
  // Draft?" dialog on top of it (which hides the screen title).
  await browser.waitUntil(
    async () => (await byDesc('Collection Details').isExisting()) || (await byDesc('Resume Visit Draft?').isExisting()),
    { timeout: 15000, timeoutMsg: 'Collection Details did not open' }
  );
}

// "Overdue Visits | N Visits" -> N (0 when there is no Overdue section).
export async function overdueCount() {
  const header = await $('android=new UiSelector().descriptionStartsWith("Overdue Visits")');
  if (!(await header.isExisting())) return 0;
  return Number(((await header.getAttribute('content-desc')).match(/(\d+)\s+Visits/) || [])[1]);
}

// Open the Overdue section only if it is really closed. The cards load a
// moment after the tab opens; tapping the header too early FOLDS an open
// section, so wait for the cards first.
export async function expandOverdue() {
  const cardsShown = async () => (await $$('android=new UiSelector().descriptionContains("OVERDUE")')).length > 0;
  const appeared = await browser.waitUntil(cardsShown, { timeout: 8000, interval: 500 }).then(() => true, () => false);
  if (appeared) return;
  await $('android=new UiSelector().descriptionStartsWith("Overdue Visits")').click();
  await browser.pause(1500);
  await browser.waitUntil(cardsShown, { timeout: 8000, timeoutMsg: 'The Overdue section did not open' });
}

// Swipe the horizontal overdue carousel until a card for `siteName` shows.
// Returns { card, y, x } of that card's label.
//
// The app shows the overdue list it loaded earlier (offline-first) and
// refreshes it in the background, so a site created seconds ago through the
// API may be missing at first. If it is not found: leave the tab, give the
// app time to refresh, come back and search again (up to 4 rounds).
export async function findOverdueCard(siteName) {
  const { width } = await driver.getWindowSize();
  const pendingOnScreen = async () => {
    for (const e of await $$('android=new UiSelector().descriptionStartsWith("Overdue Visits")')) {
      const p = await e.getLocation().catch(() => null);
      if (p && p.x >= 0 && p.x < width * 0.5) return true;
    }
    return false;
  };
  for (let round = 0; round < 4; round++) {
    if (round === 1) {
      console.log(`[overdue] "${siteName}" not in the list yet - leaving the tab and coming back`);
      await HomePage.homeTab.click();
      await browser.pause(6000);
      await openVisitsTab();
    } else if (round >= 2) {
      // switching tabs does not reload the list; reopening the app does
      console.log(`[overdue] "${siteName}" still missing - reopening the app (round ${round + 1})`);
      const { APP_ID } = await import('../support/app.js');
      const { passProjectPickerIfShown } = await import('./visit.flow.js');
      await driver.terminateApp(APP_ID);
      await browser.pause(1500);
      await driver.activateApp(APP_ID);
      await passProjectPickerIfShown();
      await browser.pause(5000);
      await openVisitsTab();
    }
    await selectVisitsTab('Pending');
    await expandOverdue().catch(() => {});
    let lastFirst = '';
    for (let i = 0; i < 40; i++) {
      // only the Overdue carousel - the same site can also be listed under Upcoming
      const limit = await upcomingHeaderY();
      for (const c of await $$(`android=new UiSelector().descriptionContains("${siteName}")`)) {
        const p = await c.getLocation().catch(() => null);
        if (p && p.x >= 0 && p.x < width * 0.8 && p.y < limit) return { card: c, ...p };
      }
      // Swipe ON a card only: a sideways swipe anywhere else slides the whole
      // page to the Completed tab. ($$()[0] throws on an empty list, so check.)
      const cards = await $$('android=new UiSelector().descriptionContains("OVERDUE")');
      if (cards.length === 0) break;
      const first = (await cards[0].getAttribute('content-desc').catch(() => '')) + (await cards[0].getLocation()).x;
      if (first === lastFirst) break; // the carousel did not move: its end
      lastFirst = first;
      const { y } = await cards[0].getLocation();
      await driver.execute('mobile: swipeGesture', { left: Math.round(width * 0.1), top: y, width: Math.round(width * 0.8), height: 200, direction: 'left', percent: 0.75 });
      await browser.pause(600);
      if (!(await pendingOnScreen())) break; // slid to Completed: start this round again
    }
  }
  throw new Error(`No overdue card for "${siteName}"`);
}

// Is there an overdue card for `siteName`? (false instead of an error)
export async function hasOverdueCard(siteName) {
  return findOverdueCard(siteName).then(() => true, () => false);
}

// The button with `label` that belongs to the card at (x, y): same column, just below.
export async function cardButton(label, { x, y }) {
  let best;
  let bestD = Infinity;
  for (const b of await $$(`~${label}`)) {
    const p = await b.getLocation().catch(() => null);
    if (!p || p.y < y) continue;
    const d = Math.abs(p.x - x) + (p.y - y) / 4;
    if (d < bestD) {
      best = b;
      bestD = d;
    }
  }
  if (!best) throw new Error(`No "${label}" button on the card`);
  return best;
}
