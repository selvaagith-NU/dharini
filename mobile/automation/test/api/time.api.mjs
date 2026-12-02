// FC-6 TIME & DATES on the server - no emulator needed (added 2026-12-01).
//   npm run test:api
//
// Field work is offline for hours or days and the project runs on India time
// (IST = UTC+5:30), while the server and database work in UTC.
//  T1  KNOWN BUG F70: the visit / sample time the phone sends (when the work
//      was actually done) must be kept - not replaced by the time the server
//      happened to receive it (offline visits sync later).
//  T2  KNOWN BUG F71: a visit completed at 00:30 IST belongs to THAT India
//      day in the date filter (00:00-05:30 IST is still the previous day in UTC).
// The server's own clock cannot be moved, so T2 sets one test visit's
// completion time in the ISOLATED test database to 00:30 IST (container
// E2E_PG_CONTAINER, default dharini-e2e-postgres - set it when testing a second backend).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { apiToken } from '../support/api.js';
import { createSite, siteVisits, submitVisitAs, uniqueName } from '../support/fixtures.js';

process.env.TEST_OTP ??= '123456';
const BASE = process.env.E2E_API || 'http://127.0.0.1:4100';
const C2 = 'e2e-collector2@example.com';
const istDay = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);

// submitVisitAs, but the phone says the work was done at `when`
async function submitDoneAt(site, visit, barcode, when) {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('/submit-visit')) {
      const b = JSON.parse(opts.body);
      b.visitData.visitedAt = when;
      b.visitData.visitStartedAt = when;
      b.samples.forEach((s) => { s.collectedAt = when; });
      return orig(url, { ...opts, body: JSON.stringify(b) });
    }
    return orig(url, opts);
  };
  try { await submitVisitAs(C2, site, visit, { barcodes: [barcode] }); } finally { globalThis.fetch = orig; }
}

describe('FC-6 time and dates on the server', () => {
  test('KNOWN BUG F70: T1 a visit done offline 2 days ago keeps its real date (visit and sample), not the sync date', async () => {
    const site = await createSite({ name: uniqueName('Done 2 days ago') });
    const [visit] = await siteVisits(site);
    const when = new Date(Date.now() - 2 * 86400000).toISOString();
    const barcode = `T1${Date.now().toString(36).toUpperCase()}`;
    await submitDoneAt(site, visit, barcode, when);
    const done = (await siteVisits(site)).find((v) => v.isCompleted);
    const sample = (done?.samples ?? []).find((s) => s.barcode === barcode);
    console.log(`[T1] phone: done at ${when} | server: visitedAt ${done?.visitedAt}, visitStartedAt ${done?.visitStartedAt}, sample collectedAt ${sample?.collectedAt}`);
    const off = (iso) => Math.abs(new Date(iso).getTime() - new Date(when).getTime()) / 3600000;
    assert.ok(off(done.visitedAt) < 1, `visit date replaced by the sync time: ${done.visitedAt} instead of ${when} (${off(done.visitedAt).toFixed(1)} h off)`);
    assert.ok(off(sample.collectedAt) < 1, `sample collection date replaced by the sync time: ${sample.collectedAt} instead of ${when}`);
  });

  test('KNOWN BUG F71: T2 a visit completed at 00:30 IST is listed under THAT India day in the Completed date filter', async () => {
    const site = await createSite({ name: uniqueName('Done at 00:30') });
    const [visit] = await siteVisits(site);
    await submitVisitAs(C2, site, visit, { barcodes: [`T2${Date.now().toString(36).toUpperCase()}`] });
    const today = istDay(Date.now());
    const at = new Date(`${today}T00:30:00+05:30`).toISOString(); // = previous day 19:00 UTC
    execFileSync('docker', ['exec', '-i', process.env.E2E_PG_CONTAINER || 'dharini-e2e-postgres', 'psql', '-U', 'postgres', '-d', 'dharini_e2e', '-v', 'ON_ERROR_STOP=1', '-c',
      `UPDATE visits SET "visitedAt"='${at}' WHERE id='${visit.id}'`]);
    const token = await apiToken(C2);
    const listed = async (day) => {
      const r = await fetch(`${BASE}/projects/${site.projectId}/visits?page=1&limit=500&startDate=${day}&endDate=${day}&visitStatus=completed`, { headers: { Authorization: `Bearer ${token}` } }).then((x) => x.json());
      const arr = Array.isArray(r.data) ? r.data : r.data?.items ?? r.data?.data ?? [];
      return arr.some((v) => v.id === visit.id);
    };
    const yesterday = istDay(Date.now() - 86400000);
    const onToday = await listed(today);
    const onYesterday = await listed(yesterday);
    console.log(`[T2] completed at 00:30 IST on ${today}: listed under ${today} = ${onToday}, under ${yesterday} = ${onYesterday}`);
    assert.ok(onToday && !onYesterday, `a visit done at 00:30 IST on ${today} is listed under ${onYesterday ? yesterday : 'no day'} (the filter uses the UTC date)`);
  });
});
