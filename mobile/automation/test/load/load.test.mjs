// FC-7 LOAD test - the end-of-day sync burst (no emulator needed).
//   npm run test:load            (LOAD_OK=20 and LOAD_N=40 visits by default)
//   LOAD_N=100 npm run test:load
//
// Added 2026-12-01 (TEST-STRATEGY §7, risks R-A loss / R-B duplicates / R-D
// slowness). Runs against the ISOLATED e2e backend only - never demo/live.
// Each run adds LOAD_N + 10 sites with their visits and samples to the test
// database (assigned to collector, collector3 and multi - NOT to collector2,
// whose phone lists the UI tests read).
//
//   L1a sync burst within the server's capacity: LOAD_OK (20) visits x 5
//       samples at the same moment -> all saved once, no errors
//   L1b sync burst: LOAD_N (40) visits x 5 samples at the same moment by three
//       collectors (a team coming back into signal) -> every visit completed
//       once, every sample once, no 5xx, response times reported
//       KNOWN BUG F68: above ~20 at once half fail with 500 (DB pool of 20,
//       5 s connect timeout - verified 1 Dec: 10 ok, 20 ok, 40 -> 20 x 500)
//   L2  retry storm: 6 visits each sent 3 times at once (18 requests - below
//       the F68 limit, so only "resent = still once" is tested) -> once each
//   L3  reading after the burst: Visits / Samples lists stay fast
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { apiToken } from '../support/api.js';
import { createSite, siteVisits, profileOf, projectId } from '../support/fixtures.js';

process.env.TEST_OTP ??= '123456';
const BASE = process.env.E2E_API || 'http://127.0.0.1:4100';
const N = Number(process.env.LOAD_N || 40);
const N_OK = Number(process.env.LOAD_OK || 20);
const RETRY_VISITS = 6;
const SAMPLES = 5;
const P95_LIMIT_MS = Number(process.env.LOAD_P95_MS || 10000);
const TEAM = ['e2e-collector@example.com', 'e2e-collector3@example.com', 'e2e-multi@example.com'];
const RUN = Date.now().toString(36).toUpperCase();

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] ?? 0;
};
const stats = (ms) => `n=${ms.length} p50=${pct(ms, 50)}ms p95=${pct(ms, 95)}ms max=${Math.max(...ms)}ms`;

// cached ids for the submit body (as the app sends it - see fixtures.submitVisitAs)
const ids = {};
async function prepare() {
  const t = await apiToken(TEAM[0]);
  const get = async (path) => (await (await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${t}` } })).json());
  const arr = (r) => (Array.isArray(r.data) ? r.data : r.data?.items ?? r.data?.data ?? []);
  ids.ai = arr(await get('/disease')).find((d) => d.shortName === 'AI').id;
  ids.air = arr(await get('/sample-type?page=1&limit=200')).find((x) => x.name === 'Air').id;
  for (const email of TEAM) {
    const me = await profileOf(email);
    ids[email] = { id: me.id, team: me.team?.id ?? me.roles?.[0]?.team?.id, token: await apiToken(email) };
  }
}

function body(email, site, barcodes) {
  const u = ids[email];
  const now = new Date().toISOString();
  return {
    visitData: {
      siteId: site.id, projectId: site.projectId, teamId: u.team, visitedBy: [u.id],
      isCompleted: true, visitStatus: 'completed', visitedAt: now, visitStartedAt: now, photos: [], comment: `load ${RUN}`,
    },
    samples: barcodes.map((barcode) => ({
      replicates: 'not collected', barcode, diseases: [ids.ai], sampleType: ids.air,
      collectedBy: u.id, quantity: 1, unit: 'mL (millilitre)', comment: `load ${RUN}`,
    })),
  };
}

// one submit, timed; never throws (the result says what happened)
async function submit(email, site, visit, b) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/projects/${site.projectId}/visits/${visit.id}/submit-visit`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ids[email].token}` },
      body: JSON.stringify(b),
    });
    const text = await res.text();
    return { status: res.status, ms: Date.now() - t0, text: text.slice(0, 200) };
  } catch (e) {
    return { status: 0, ms: Date.now() - t0, text: e.message };
  }
}

// sites + their planned round-1 visit, made BEFORE the timed part
async function makeSites(count, label) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const email = TEAM[i % TEAM.length];
    const site = await createSite({ name: `Auto load ${label} ${RUN} ${String(i).padStart(3, '0')}`, collectors: [email] });
    const [visit] = await siteVisits(site, email);
    assert.ok(visit, `setup: site ${site.name} has no planned visit`);
    out.push({ email, site, visit, barcodes: Array.from({ length: SAMPLES }, (_, k) => `LD${RUN}${label}${i}X${k}`) });
  }
  return out;
}

// server check: one completed round, each barcode exactly once
async function check(job) {
  const vs = await siteVisits(job.site, job.email);
  const done = vs.filter((v) => v.isCompleted);
  const seen = vs.flatMap((v) => (v.samples ?? []).map((s) => s.barcode));
  const missing = job.barcodes.filter((b) => !seen.includes(b));
  const twice = job.barcodes.filter((b) => seen.filter((x) => x === b).length > 1);
  return { done: done.length, missing, twice };
}

describe(`FC-7 load - ${N} visits x ${SAMPLES} samples sent at once`, () => {
  before(async () => { await prepare(); });

  async function burst(N, tag) {
    const jobs = await makeSites(N, tag);
    console.log(`[L1-${tag}] ${N} sites ready - sending ${N} visits at once`);
    const t0 = Date.now();
    const results = await Promise.all(jobs.map((j) => submit(j.email, j.site, j.visit, body(j.email, j.site, j.barcodes))));
    const wall = Date.now() - t0;
    const byStatus = results.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
    console.log(`[L1-${tag}] all answered in ${wall} ms; status: ${JSON.stringify(byStatus)}; ${stats(results.map((r) => r.ms))}`);
    results.filter((r) => r.status >= 300 || r.status === 0).slice(0, 3).forEach((r) => console.log(`[L1-${tag}] failed answer: ${r.status} ${r.text}`));

    const checks = [];
    for (const j of jobs) checks.push(await check(j));
    const notDone = checks.filter((c) => c.done !== 1).length;
    const missing = checks.reduce((n, c) => n + c.missing.length, 0);
    const twice = checks.reduce((n, c) => n + c.twice.length, 0);
    console.log(`[L1-${tag}] server: rounds not completed exactly once ${notDone}/${N}; samples missing ${missing}/${N * SAMPLES}; samples twice ${twice}`);

    assert.equal(results.filter((r) => r.status >= 500 || r.status === 0).length, 0, 'server errors / dropped connections during the burst');
    assert.equal(missing, 0, `${missing} samples not saved on the server (answered 500 - the phone keeps them and retries later, sync_service)`);
    assert.equal(twice, 0, `${twice} samples were saved twice`);
    assert.equal(notDone, 0, `${notDone} rounds not completed exactly once`);
    assert.ok(pct(results.map((r) => r.ms), 95) <= P95_LIMIT_MS, `95% of submits should answer within ${P95_LIMIT_MS} ms (got ${pct(results.map((r) => r.ms), 95)} ms)`);
  }

  test(`L1a sync burst within capacity: ${N_OK} visits (${N_OK * SAMPLES} samples) at the same moment -> all saved once, no server errors`, { timeout: 30 * 60000 }, () => burst(N_OK, 'A'));

  test(`KNOWN BUG F68: L1b sync burst: ${N} visits (${N * SAMPLES} samples) at the same moment -> all saved once, no server errors`, { timeout: 30 * 60000 }, () => burst(N, 'B'));

  test(`L2 retry storm: ${RETRY_VISITS} visits each sent 3 times at once -> still once each`, { timeout: 15 * 60000 }, async () => {
    const jobs = await makeSites(RETRY_VISITS, 'R');
    const results = await Promise.all(jobs.flatMap((j) => {
      const b = body(j.email, j.site, j.barcodes); // the SAME body each time, as a phone resends it
      return [0, 1, 2].map(() => submit(j.email, j.site, j.visit, b));
    }));
    const byStatus = results.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
    console.log(`[L2] ${RETRY_VISITS * 3} submits: status ${JSON.stringify(byStatus)}; ${stats(results.map((r) => r.ms))}`);
    results.filter((r) => r.status >= 300 || r.status === 0).slice(0, 3).forEach((r) => console.log(`[L2] answer: ${r.status} ${r.text}`));
    const checks = [];
    for (const j of jobs) checks.push(await check(j));
    console.log(`[L2] server: ${checks.map((c) => `done ${c.done}, missing ${c.missing.length}, twice ${c.twice.length}`).join(' | ')}`);
    assert.equal(results.filter((r) => r.status >= 500 || r.status === 0).length, 0, 'server errors on the retried submits');
    assert.ok(checks.every((c) => c.missing.length === 0), 'samples LOST in the retry storm');
    assert.ok(checks.every((c) => c.twice.length === 0), 'samples saved TWICE in the retry storm');
    assert.ok(checks.every((c) => c.done === 1), 'a retried visit made more than one completed round');
  });

  test('L3 reading after the burst: Visits and Samples lists answer quickly', { timeout: 10 * 60000 }, async () => {
    const p = await projectId('E2E-001');
    const token = ids[TEAM[0]].token;
    const timed = async (path) => {
      const t0 = Date.now();
      const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      await r.text();
      return { ms: Date.now() - t0, status: r.status };
    };
    for (const [what, path] of [
      ['Visits list (page of 50)', `/projects/${p}/visits?page=1&limit=50`],
      ['Samples list (page of 50)', `/projects/${p}/samples?page=1&limit=50`],
      ['Sites list (page of 50)', `/projects/${p}/sites?page=1&limit=50`],
    ]) {
      const rs = [];
      for (let i = 0; i < 10; i++) rs.push(await timed(path));
      // and 10 at once (several phones opening the app together)
      rs.push(...(await Promise.all(Array.from({ length: 10 }, () => timed(path)))));
      console.log(`[L3] ${what}: ${stats(rs.map((r) => r.ms))}; status ${[...new Set(rs.map((r) => r.status))].join(',')}`);
      assert.ok(rs.every((r) => r.status === 200), `${what} failed`);
      assert.ok(pct(rs.map((r) => r.ms), 95) <= P95_LIMIT_MS, `${what} too slow: p95 ${pct(rs.map((r) => r.ms), 95)} ms`);
    }
  });
});
