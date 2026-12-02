// Small, reusable UI helpers for this Flutter app.
//
// Why these exist: Android's own "scroll until visible" (UiScrollable) does
// not work reliably with Flutter screens, and hideKeyboard() often fails with
// "The software keyboard cannot be hidden". These helpers do the same jobs in
// ways that work with this app.

// Position and size of an element: { x, y, width, height }.
export async function rectOf(el) {
  return { ...(await el.getLocation()), ...(await el.getSize()) };
}

// Elements by accessibility label (Flutter exposes visible text this way).
export const byDesc = (text) => $(`~${text}`);

// A text input found by its placeholder ("hint"). NOTE: Flutter clears the
// hint attribute once the field has text, so use this to find an EMPTY field.
export const inputByHint = (hint) => $(`//android.widget.EditText[@hint="${hint}"]`);

// Close the on-screen keyboard if it is open. Pressing Android's Back closes
// the keyboard; we only press it when the keyboard is really showing,
// otherwise Back would leave the screen.
export async function closeKeyboard() {
  if (await driver.isKeyboardShown()) {
    await driver.back();
    await browser.pause(300);
  }
}

// Swipe the screen content one step. direction: 'down' shows what is below.
//
// The swipe runs along the LEFT EDGE of the screen on purpose: forms contain a
// map, and a swipe that starts on the map pans the map instead of scrolling
// the page. The map does not reach the screen edge.
async function swipe(direction) {
  const { width, height } = await driver.getWindowSize();
  await driver.execute('mobile: scrollGesture', {
    left: 2,
    top: Math.round(height * 0.25),
    width: Math.max(10, Math.round(width * 0.03)),
    height: Math.round(height * 0.5),
    direction,
    percent: 0.7,
  });
  await browser.pause(400);
}

// Is the element on screen and not hidden under the app bar / keyboard area?
async function isComfortablyVisible(el) {
  if (!(await el.isExisting()) || !(await el.isDisplayed())) return false;
  const { height } = await driver.getWindowSize();
  const { y, height: h } = await rectOf(el);
  // Top 10% is the app bar; the bottom 3% is the gesture bar.
  return y > height * 0.1 && y + h < height * 0.97;
}

// Scroll until `getElement()` is comfortably on screen. Tries downwards first,
// then upwards. getElement is a function so the element is looked up fresh
// after every swipe (Flutter only builds what is near the screen).
export async function scrollIntoView(getElement, { maxSwipes = 15, label = 'element' } = {}) {
  await closeKeyboard();
  for (const direction of ['down', 'up']) {
    for (let i = 0; i < maxSwipes; i++) {
      if (await isComfortablyVisible(await getElement())) return getElement();
      await swipe(direction);
    }
  }
  if (await isComfortablyVisible(await getElement())) return getElement();
  // Save what WAS on screen, to see why the element was not found.
  const fs = await import('node:fs');
  fs.mkdirSync('./screenshots', { recursive: true });
  const file = `./screenshots/scroll-fail-${label.replace(/\W+/g, '_')}.xml`;
  fs.writeFileSync(file, await driver.getPageSource());
  throw new Error(`Could not scroll ${label} into view (screen saved to ${file})`);
}

// Clear a field and type a value, then close the keyboard.
export async function typeInto(el, value) {
  await el.click();
  await el.clearValue();
  if (value !== '') await el.addValue(String(value));
  await closeKeyboard();
}

// The app's dropdowns open a bottom sheet with a "Search..." box and one
// button per option. Type to filter, close the keyboard, then tap the option.
//
// A tap made while the list is still redrawing (keyboard closing, filter
// updating) can be lost - the sheet then stays open. So after tapping we check
// the sheet closed and tap again if not (up to 3 times). Pass retry: false for
// a list that toggles items on/off, where a second tap would undo the first.
export async function pickFromSheet(option, { exact = true, retry = true } = {}) {
  const sel = exact
    ? `//android.widget.Button[@content-desc="${option}"]`
    : `//android.widget.Button[contains(@content-desc,"${option}")]`;
  const search = await $('//android.widget.EditText[@hint="Search..."]');
  const hasSearch = await search.waitForDisplayed({ timeout: 6000 }).then(() => true, () => false);
  if (hasSearch) {
    await search.click();
    await search.addValue(option);
    await closeKeyboard();
    await browser.pause(700);
  } else {
    // Some sheets have no search box (e.g. the collector list while OFFLINE,
    // which shows only the phone's own user): tap the option directly.
    const direct = `//*[@content-desc="${option}" or @text="${option}"]`;
    const item = await $(direct);
    await item.waitForDisplayed({ timeout: 6000, timeoutMsg: `The dropdown list did not open (no search box and no "${option}")` });
    await item.click();
    await browser.pause(700);
    return;
  }

  for (let attempt = 1; attempt <= (retry ? 3 : 1); attempt++) {
    const item = await $(sel);
    await item.waitForDisplayed({ timeout: 10000, timeoutMsg: `Option "${option}" is not in the list` });
    await item.click();
    await browser.pause(700);
    if (!(await isSheetOpen())) return;
  }
  if (retry) throw new Error(`Tapped "${option}" 3 times but the list did not close`);
}

// Is a bottom-sheet list still open? (Some multi-select sheets stay open.)
export async function isSheetOpen() {
  return (await $('//android.widget.EditText[@hint="Search..."]')).isExisting();
}

// The clickable box just BELOW a label - how this app's dropdowns are laid out
// ("State" label, then the box). Finds the nearest clickable element under the
// label. Useful because every empty dropdown says "Select an option".
//
// Two traps it avoids: (1) if the label is low on the screen, its box can be
// hidden under the bottom button bar, so the label is first scrolled up;
// (2) the pinned bottom button ("Proceed", "Create Site"...) is never taken
// as the control - tapping it would move to the next screen.
export async function controlBelow(labelText) {
  const { width, height } = await driver.getWindowSize();
  let label = await byDesc(labelText);
  if ((await rectOf(label)).y > height * 0.6) {
    await driver.execute('mobile: scrollGesture', {
      left: 2, top: Math.round(height * 0.3), width: Math.max(10, Math.round(width * 0.03)), height: Math.round(height * 0.4),
      direction: 'down', percent: 0.6,
    });
    await browser.pause(500);
    label = await byDesc(labelText);
  }
  const { y: labelY } = await rectOf(label);
  const candidates = await $$('//*[@clickable="true"]');
  let best;
  let bestY = Infinity;
  for (const c of candidates) {
    // An element can vanish while we measure (the screen is still settling);
    // skip it instead of failing.
    const y = await rectOf(c).then(
      (r) => r.y,
      () => Infinity
    );
    if (y > height * 0.88) continue; // the pinned bottom button bar
    if (y > labelY && y < bestY) {
      best = c;
      bestY = y;
    }
  }
  if (!best) throw new Error(`No control found below "${labelText}"`);
  return best;
}

// The app shows "You are working offline..." when it thinks there is no
// internet. It decides this by asking https://www.google.com with a 2-second
// limit, so on a slow network it can flip to offline even though the Dharini
// server is reachable. Anything saved while "offline" stays on the phone.
// Call this before saving, so tests check the online path on purpose.
export async function waitUntilOnline(timeout = 60000) {
  const banner = () => $('android=new UiSelector().descriptionContains("working offline")');
  await browser.waitUntil(async () => !(await banner().isExisting()), {
    timeout,
    interval: 1000,
    timeoutMsg: `The app stayed in OFFLINE mode for ${timeout / 1000}s (it checks google.com with a 2s limit)`,
  });
}

// Every label on the current screen, top to bottom, as one text (scrolls to
// the end). Flutter merges some widgets into one label with line breaks, so
// checks use "contains". Used by the "what the screen shows" tests.
export async function readWholeScreen({ maxSwipes = 20 } = {}) {
  const { height } = await driver.getWindowSize();
  const seen = new Set();
  const decode = (s) => s.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  // one page-source call per screenful (asking element by element is slow
  // and times out while the app animates something)
  let src = await driver.getPageSource();
  for (let i = 0; i < maxSwipes; i++) {
    for (const m of src.matchAll(/content-desc="([^"]*)"/g)) {
      const d = decode(m[1]);
      if (d && d !== 'null') seen.add(d);
    }
    await driver.execute('mobile: scrollGesture', { left: 2, top: Math.round(height * 0.3), width: 30, height: Math.round(height * 0.45), direction: 'down', percent: 0.8 });
    await browser.pause(600);
    const next = await driver.getPageSource();
    if (next === src) break;
    src = next;
  }
  return [...seen].join('\n');
}

// The labels visible RIGHT NOW, in screen order, duplicates kept (for
// screens that repeat a label, e.g. Home's two "PENDING" cards).
export async function screenTextNow() {
  const src = await driver.getPageSource();
  const decode = (s) => s.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...src.matchAll(/content-desc="([^"]*)"/g)].map((m) => decode(m[1])).filter((d) => d && d !== 'null').join('\n');
}

// Drag the page so `el` sits near the top of the screen (exact, no fling).
export async function dragToTop(el, topFraction = 0.15) {
  const { width, height } = await driver.getWindowSize();
  const { y } = await el.getLocation();
  const target = Math.round(height * topFraction);
  if (y <= target + 20) return;
  const startY = Math.min(Math.round(height * 0.85), y);
  const endY = Math.max(target, startY - (y - target));
  await driver.execute('mobile: dragGesture', { startX: Math.round(width * 0.03), startY, endX: Math.round(width * 0.03), endY, speed: 1500 });
  await browser.pause(800);
}

// The part of a readWholeScreen() text between two headings (null if `from`
// is not on the screen).
export function sectionOf(text, from, to) {
  const a = text.indexOf(from);
  if (a < 0) return null;
  const b = to ? text.indexOf(to, a + from.length) : -1;
  return text.slice(a + from.length, b > a ? b : undefined);
}
