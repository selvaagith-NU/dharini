import { loginAs } from '../flows/login.flow.js';
import VisitFlow from '../pageobjects/visit-flow.page.js';
import { resetApp } from '../support/app.js';
import { createSite, siteVisits, waitForVisit, uniqueName, EMULATOR_GPS } from '../support/fixtures.js';
import { COLLECTOR, PROJECT, quickVisitFromDetails, recoverToHome, readyOnHome } from '../flows/visit.flow.js';

// Which round does "Add Visit" fill?
//
// Online, Add Visit always asks the server for a NEW visit "now". The server
// (visits.service.ts findReusableVisit) re-uses a planned visit ONLY when
// today is the site's START date. On any other day it creates an extra
// visit - even when a round is overdue, or a round is planned for today.
// That is why the problem shows up only sometimes (F19).
//
// Each case: create the site through the API, then Home -> Add Visit -> pick
// the site -> shortest valid visit -> Submit, then read the rounds on the
// server. Expected (what a collector means): the visit fills the open round
// (the overdue one first, else today's), and no extra round appears.

// Rounds as a short text, for the log and failure messages.
const show = (visits) => visits.map((v) => `R${v.round} ${String(v.visitScheduledAt).slice(0, 10)} ${v.isCompleted ? 'DONE' : v.visitStatus}`).join(' | ');

async function addVisitOn(site) {
  const before = await siteVisits(site);
  await VisitFlow.openAddVisit();
  await VisitFlow.chooseExistingSite(site.name);
  await quickVisitFromDetails();
  await waitForVisit(site, (v) => v.isCompleted, { what: 'a completed visit' });
  const after = await siteVisits(site);
  console.log(`[add-visit] ${site.name}\n   before: ${show(before)}\n   after:  ${show(after)}`);
  return { before, after, done: after.find((v) => v.isCompleted) };
}

describe('Add Visit – round selection (which round a visit started from Home → Add Visit completes)', () => {
  before(async () => {
    await driver.setGeoLocation({ ...EMULATOR_GPS, altitude: 900 });
    await resetApp();
    await loginAs({ email: COLLECTOR, otp: process.env.TEST_OTP, projectCode: PROJECT });
  });

  beforeEach(readyOnHome);
  afterEach(recoverToHome);

  it('site STARTING TODAY (Once): Add Visit fills round 1, no extra visit', async () => {
    const site = await createSite({ name: uniqueName('AV once today') });
    const { before, after, done } = await addVisitOn(site);
    expect(done.round).toBe(1);
    expect(after.length).toBe(before.length);
  });

  it('site STARTING TODAY (Daily): Add Visit fills round 1 (today), no extra visit', async () => {
    const site = await createSite({ name: uniqueName('AV daily today'), interval: 1 });
    const { before, after, done } = await addVisitOn(site);
    expect(done.round).toBe(1);
    expect(after.length).toBe(before.length);
  });

  it('KNOWN BUG F19: round 1 OVERDUE (Once, started 2 days ago): Add Visit should fill round 1', async () => {
    const site = await createSite({ name: uniqueName('AV once overdue'), startDaysAgo: 2 });
    const { before, after, done } = await addVisitOn(site);
    expect(after.length).toBe(before.length); // no extra round
    expect(done.round).toBe(1);
  });

  it('KNOWN BUG F19: Daily, started 2 days ago (rounds 1-2 overdue, round 3 today): Add Visit should fill an open round', async () => {
    const site = await createSite({ name: uniqueName('AV daily overdue'), interval: 1, startDaysAgo: 2 });
    const { before, after, done } = await addVisitOn(site);
    expect(after.length).toBe(before.length); // no extra round
    expect([1, 3]).toContain(done.round); // the overdue round 1, or today's round 3
  });

  it('KNOWN BUG F19: Daily, started YESTERDAY (round 2 planned today): Add Visit should fill today\'s round, not add one', async () => {
    const site = await createSite({ name: uniqueName('AV daily yday'), interval: 1, startDaysAgo: 1 });
    const { before, after } = await addVisitOn(site);
    expect(after.length).toBe(before.length); // no extra round
  });
});
