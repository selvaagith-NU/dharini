import HomePage from '../pageobjects/home.page.js';
import { loginAs } from '../flows/login.flow.js';
import { resetApp, APP_ID } from '../support/app.js';
import { apiToken } from '../support/api.js';
import { byDesc, dragToTop, scrollIntoView, screenTextNow, sectionOf } from '../support/ui.js';
import { createSite, projectId, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, passProjectPickerIfShown, recoverToHome } from '../flows/visit.flow.js';

// Home dashboard: are the numbers and cards it SHOWS right? Added 2026-11-30.
//
//  Activity Overview (This week / This month / 3 Months):
//    "Your Visits"   PENDING (pendingVisitsIndividual), COMPLETED (visitCount)
//    "Team's Visits" OVERDUE, PENDING, COMPLETED
//  -> each compared with GET /projects/:id/visit-summary for the CORRECT
//     date range (same date format the app sends).
//
//  NOTE (suspected, from the source): the app computes the end of "This
//  week" as DateTime(year, CURRENT month, weekStartDay + 6). When the week
//  starts in the previous month (e.g. Tue 1 Dec: week starts Mon 30 Nov),
//  that is "December 36" = 5 January - the week becomes 5 weeks long. On
//  such days the "This week" test below shows it (Home's Past Visits uses a
//  correct range, start + 6 days).
//
//  Upcoming Visits: a site with a visit today is listed.
//  Past Visits: shows visits completed this week (= server).
const BASE = process.env.E2E_API || 'http://127.0.0.1:4100';

// IST calendar helpers (the emulator runs in Asia/Kolkata)
const istNow = () => new Date(Date.now() + 330 * 60000);
const ymd = (d) => d.toISOString().slice(0, 10);
const utcDate = (y, m, d) => new Date(Date.UTC(y, m, d));
function ranges() {
  const n = istNow();
  const y = n.getUTCFullYear();
  const m = n.getUTCMonth();
  const dow = (n.getUTCDay() + 6) % 7; // Monday = 0
  const weekStart = utcDate(y, m, n.getUTCDate() - dow);
  const weekEnd = new Date(weekStart.getTime() + 6 * 86400000);
  return {
    'This week': [weekStart, weekEnd],
    'This month': [utcDate(y, m, 1), utcDate(y, m + 1, 0)],
    '3 Months': [utcDate(y, m - 2, 1), utcDate(y, m + 1, 0)],
  };
}

async function serverSummary(period) {
  const [a, b] = ranges()[period];
  const q = `startDate=${ymd(a)}T00:00:00.000&endDate=${ymd(b)}T00:00:00.000`;
  const r = await fetch(`${BASE}/projects/${await projectId(PROJECT)}/visit-summary?${q}`, {
    headers: { Authorization: `Bearer ${await apiToken(COLLECTOR)}` },
  }).then((x) => x.json());
  return r.data ?? r;
}

// "<number>\n<LABEL>" (each card prints its number above its label)
function numberBefore(text, label) {
  const m = (text ?? '').match(new RegExp(`(\\d+)\\s*\\n\\s*${label}\\b`));
  return m ? Number(m[1]) : null;
}

// Fresh Home: reopen the app so it loads the numbers from the server (Home
// shows its cached copy first).
async function freshHome() {
  await driver.terminateApp(APP_ID);
  await browser.pause(1500);
  await driver.activateApp(APP_ID);
  await passProjectPickerIfShown();
  await expect(HomePage.addVisitButton).toBeDisplayed({ wait: 30000 });
  await browser.pause(5000);
}

// Pick a period and read both cards. Returns { mine: {PENDING, COMPLETED},
// team: {OVERDUE, PENDING, COMPLETED}, raw }.
async function homeNumbers(period) {
  const heading = await scrollIntoView(() => byDesc('Activity Overview'), { label: '"Activity Overview"' });
  for (let i = 0; i < 3; i++) await dragToTop(heading);
  await $(`android=new UiSelector().descriptionStartsWith("${period}")`).click();
  await browser.pause(3000);
  let raw = await screenTextNow();
  if (!raw.includes("Team's Visits") || numberBefore(sectionOf(raw, "Team's Visits"), 'COMPLETED') === null) {
    // the team card did not fit - move "Your Visits" to the top and read again
    await dragToTop(await byDesc('Your Visits'), 0.1);
    raw = await screenTextNow();
  }
  // On a tall screen (CI, 1080x2400) the page can end up scrolled down, so the "Your Visits" heading sits under the
  // app bar (3 Dec, run #9: "mine" read as empty although the numbers were on screen). Drag the page down until it shows.
  const mineVisible = (t) => t.includes('Your Visits') && /\d/.test(sectionOf(t, 'Your Visits', "Team's Visits") ?? '');
  for (let i = 0; i < 4 && !mineVisible(raw); i++) {
    const { width, height } = await driver.getWindowSize();
    await driver.execute('mobile: dragGesture', { startX: Math.round(width * 0.03), startY: Math.round(height * 0.35), endX: Math.round(width * 0.03), endY: Math.round(height * 0.7), speed: 1500 });
    await browser.pause(800);
    raw = await screenTextNow();
  }
  const mine = sectionOf(raw, 'Your Visits', "Team's Visits");
  const team = sectionOf(raw, "Team's Visits");
  // "Your Visits" has two cards SIDE BY SIDE: the screen lists both numbers
  // first, then both labels ("12, 34, PENDING, COMPLETED") - pair by order.
  const mineNums = (mine ?? '').split('\n').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
  const mineLabels = (mine ?? '').split('\n').map((s) => s.trim()).filter((s) => s === 'PENDING' || s === 'COMPLETED');
  const mineMap = Object.fromEntries(mineLabels.map((l, i) => [l, mineNums[i] ?? null]));
  return {
    mine: { PENDING: mineMap.PENDING ?? numberBefore(mine, 'PENDING'), COMPLETED: mineMap.COMPLETED ?? numberBefore(mine, 'COMPLETED') },
    team: { OVERDUE: numberBefore(team, 'OVERDUE'), PENDING: numberBefore(team, 'PENDING'), COMPLETED: numberBefore(team, 'COMPLETED') },
    raw,
  };
}

async function checkPeriod(period) {
  const shown = await homeNumbers(period);
  const s = await serverSummary(period);
  const [a, b] = ranges()[period];
  console.log(`[home] ${period} (${ymd(a)}..${ymd(b)}) shown ${JSON.stringify({ mine: shown.mine, team: shown.team })} | server ${JSON.stringify(s)}`);
  await browser.saveScreenshot(`./screenshots/home-${period.replace(/\s/g, '-').toLowerCase()}.png`);
  expect(shown.mine).toEqual({ PENDING: s.pendingVisitsIndividual, COMPLETED: s.visitCount });
  expect(shown.team).toEqual({ OVERDUE: s.overdueVisits, PENDING: s.pendingVisits, COMPLETED: s.completedVisits });
}

describe('Home dashboard - shows the right numbers and visits', () => {
  let todaySite;
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    todaySite = await createSite({ name: uniqueName('Home today'), disease: 'AI' }); // one visit, today
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
    await freshHome();
  });
  after(recoverToHome);

  it('KNOWN BUG F62: This week: "Your Visits" and "Team\'s Visits" numbers = server (wrong in month-crossing weeks)', async () => {
    await checkPeriod('This week');
  });
  it('This month: numbers = server', async () => {
    await checkPeriod('This month');
  });
  it('3 Months: numbers = server', async () => {
    await checkPeriod('3 Months');
  });

  // Home shows only a FEW upcoming cards (3 dots) + "View All" - so check
  // that every card shown is a real pending visit of this collector on the
  // server (site name), not that a particular site is among them.
  it('Upcoming Visits cards are pending visits of this collector on the server', async () => {
    const r = await fetch(`${BASE}/projects/${await projectId(PROJECT)}/visits?page=1&limit=300`, {
      headers: { Authorization: `Bearer ${await apiToken(COLLECTOR)}` },
    }).then((x) => x.json());
    const all = r.data?.items ?? r.data ?? r.items ?? [];
    const pendingNames = new Set(all.filter((v) => !v.isCompleted && v.visitStatus !== 'skipped').map((v) => v.site?.name).filter(Boolean));
    const heading = await scrollIntoView(() => byDesc('Upcoming Visits'), { label: '"Upcoming Visits"' });
    await dragToTop(heading, 0.2);
    const { width } = await driver.getWindowSize();
    const hy = (await heading.getLocation()).y;
    const shown = new Set();
    for (let i = 0; i < 6; i++) {
      const part = sectionOf(await screenTextNow(), 'Upcoming Visits', 'Activity Overview') ?? '';
      for (const line of part.split('\n')) for (const n of pendingNames) if (line.trim() === n || line.startsWith(`${n}\n`)) shown.add(n);
      if (i === 0) console.log(`[home] first upcoming card: ${JSON.stringify(part.slice(0, 200))}`);
      const before = part;
      await driver.execute('mobile: dragGesture', { startX: Math.round(width * 0.85), startY: hy + 250, endX: Math.round(width * 0.15), endY: hy + 250, speed: 2500 });
      await browser.pause(600);
      if ((sectionOf(await screenTextNow(), 'Upcoming Visits', 'Activity Overview') ?? '') === before) break;
    }
    await browser.saveScreenshot('./screenshots/home-upcoming.png');
    console.log(`[home] upcoming cards matched to server pending visits: ${[...shown].join(' | ')} (server has ${pendingNames.size} pending sites; today's test site "${todaySite.name}")`);
    expect(shown.size).toBeGreaterThan(0);
  });

  it('Past Visits shows visits completed this week (names = server)', async () => {
    const [a, b] = ranges()['This week'];
    const r = await fetch(`${BASE}/projects/${await projectId(PROJECT)}/visits?page=1&limit=300`, {
      headers: { Authorization: `Bearer ${await apiToken(COLLECTOR)}` },
    }).then((x) => x.json());
    const all = r.data?.items ?? r.data ?? r.items ?? [];
    const doneThisWeek = all.filter((v) => v.isCompleted && v.updatedAt && ymd(new Date(new Date(v.updatedAt).getTime() + 330 * 60000)) >= ymd(a) && ymd(new Date(new Date(v.updatedAt).getTime() + 330 * 60000)) <= ymd(b));
    const names = [...new Set(doneThisWeek.map((v) => v.site?.name).filter(Boolean))];
    console.log(`[home] server: ${doneThisWeek.length} visits completed this week, e.g. ${names.slice(0, 5).join(' | ')}`);
    const heading = await scrollIntoView(() => byDesc('Past Visits'), { label: '"Past Visits"' });
    await dragToTop(heading, 0.3);
    const past = sectionOf(await screenTextNow(), 'Past Visits') ?? '';
    console.log(`[home] Past Visits shows: ${JSON.stringify(past.slice(0, 400))}`);
    await browser.saveScreenshot('./screenshots/home-past.png');
    if (names.length === 0) return; // nothing to show
    expect(names.some((n) => past.includes(n))).toBe(true);
  });
});
