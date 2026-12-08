// Test data made through the API, so each test starts from its own fresh
// data (and never depends on what another test or an older run left behind).
//
// Sites are created as the collector-admin, assigned to the given collectors,
// and placed ~5.6 km from the emulator's GPS point (Bengaluru), so they appear
// in "Nearby Sites" at the default 50 km radius but NOT at 2 km or 5 km.
import { apiToken } from './api.js';

const BASE = process.env.E2E_API || 'http://127.0.0.1:4100';
const ADMIN = 'e2e-cadmin@example.com';
const SUPER = 'e2e-admin@example.com'; // sees every test project (E2E-002/003 too)

// Emulator GPS (tests set it) and the site position used here.
export const EMULATOR_GPS = { latitude: 12.9716, longitude: 77.5946 };
const SITE_POINT = { latitude: 12.9461554, longitude: 77.5503844 }; // 5.56 km away

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> HTTP ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return json?.data ?? json;
}

const cache = {};
export async function projectId(code) {
  if (!cache[`p:${code}`]) {
    const list = await call('GET', '/projects?page=1&limit=100', { token: await apiToken(SUPER) });
    const arr = Array.isArray(list) ? list : list.items ?? list.data ?? [];
    cache[`p:${code}`] = arr.find((p) => p.code === code).id;
  }
  return cache[`p:${code}`];
}

export async function userId(email) {
  if (!cache[`u:${email}`]) {
    const me = await call('GET', '/users/profile', { token: await apiToken(email) });
    cache[`u:${email}`] = me.id;
  }
  return cache[`u:${email}`];
}

async function diseaseIds() {
  if (!cache.diseases) {
    const list = await call('GET', '/disease', { token: await apiToken(ADMIN) });
    const arr = Array.isArray(list) ? list : list.items ?? list.data ?? [];
    cache.diseases = Object.fromEntries(arr.map((d) => [d.shortName, d.id]));
  }
  return cache.diseases;
}

const FARM = {
  AI: { farmType: 'poultry_farm', siteSubType: 'broiler' },
  FMD: { farmType: 'cattle_farm', siteSubType: null },
  LSD: { farmType: 'cattle_farm', siteSubType: null },
};
const ALL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Create a site. startDaysAgo > 0 gives it a past (= overdue) visit.
// interval: 0 once (default - ONE visit, on the start date, so test sites do
// not flood the Visits tab), 1 daily, 7 weekly, 14 fortnightly, 30 monthly,
// 90 quarterly.
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export async function createSite({
  name,
  disease = 'AI',
  collectors = ['e2e-collector2@example.com'],
  startDaysAgo = 0,
  interval = 0,
  days,
  durationMonths = 1,
  projectCode = 'E2E-001',
  address = 'MG Road, Bengaluru',
  siteOwnerName,
  extra = {}, // any other site field, e.g. { workerNumber, siteOwnerNumber, comment }
  as = projectCode === 'E2E-001' ? ADMIN : SUPER, // who creates it (collector-admin is in E2E-001 only)
}) {
  const ids = await diseaseIds();
  // Local (IST) calendar day, as the app would pick it.
  const startMs = Date.now() + 330 * 60000 - startDaysAgo * 86400000;
  const start = new Date(startMs).toISOString().slice(0, 10);
  // "Once" collects on the start date's own weekday (as the app sets it).
  days ??= interval === 0 ? [DAY_NAMES[new Date(`${start}T00:00:00Z`).getUTCDay()]] : ALL_DAYS;
  const body = {
    name,
    ...FARM[disease],
    siteType: 'private',
    collectionConsent: 'true',
    address,
    ...(siteOwnerName ? { siteOwnerName } : {}),
    pinCode: '560001',
    regionId: 'district_525',
    ...SITE_POINT,
    photos: [],
    diseaseIds: [ids[disease]],
    collectionCollectors: await Promise.all(collectors.map(userId)),
    collectionFrequencyInterval: interval,
    collectionFrequency: 1,
    collectionDayOfWeek: days,
    collectionTime: '09:00:00',
    collectionDuration: interval === 0 ? 0 : durationMonths * 30,
    collectionStartDate: start,
    ...extra,
  };
  const site = await call('POST', `/projects/${await projectId(projectCode)}/sites`, { token: await apiToken(as), body });
  return { ...site, projectId: await projectId(projectCode) };
}

// All visits of a site (server view), sorted by round. Each has: round,
// visitStatus, isCompleted, visitScheduledAt, visitedByIds,
// diseaseQuestionnaireData, samples, totalSamples...
export async function siteVisits(site, email = 'e2e-collector2@example.com') {
  const r = await call('GET', `/projects/${site.projectId}/visits?siteId=${site.id}&page=1&limit=200`, { token: await apiToken(email) });
  const arr = Array.isArray(r) ? r : r.items ?? r.data ?? [];
  return arr.filter((v) => v.site?.id === site.id).sort((a, b) => (a.round ?? 0) - (b.round ?? 0));
}

// Wait until a visit of the site matches `predicate` (e.g. becomes completed).
export async function waitForVisit(site, predicate, { timeout = 30000, what = 'the expected visit state' } = {}) {
  let found;
  await browser.waitUntil(async () => (found = (await siteVisits(site)).find(predicate)) !== undefined, {
    timeout,
    interval: 2000,
    timeoutMsg: `Site "${site.name}": ${what} not seen on the server within ${timeout / 1000}s`,
  });
  return found;
}

// Every animal/bird recorded at a site (server view, newest first) - the same
// list the app offers under "Choose Animal ID". Each has animalTagId / birdId,
// breed, ageYears, ageMonths, gender, vaccinationStage, diseaseHistory,
// milk fields, feverObserved, vectors, dropIn* flags.
export async function siteAnimals(site, email = 'e2e-collector2@example.com') {
  const r = await call('GET', `/samples/animal-metadata/by-site/${site.id}`, { token: await apiToken(email) });
  return Array.isArray(r) ? r : r.items ?? r.data ?? [];
}

// All samples of a visit, from the visit list (each has barcode, animalMetadataId...).
export async function visitSamples(site, visitId) {
  const v = (await siteVisits(site)).find((x) => x.id === visitId);
  return v?.samples ?? [];
}

// The logged-in user's profile on the server (firstName, lastName,
// contactNumber, email, roles[0].role.name, project.name, team).
export async function profileOf(email) {
  return call('GET', '/users/profile', { token: await apiToken(email) });
}

// Change a user's name on the server (used to put names back after tests).
export async function setName(email, firstName, lastName) {
  return call('PATCH', '/users/profile', { token: await apiToken(email), body: { firstName, lastName } });
}

// Members of the user's team as the Team screen gets them:
// [{ id, firstName, lastName, siteCount, lastVisitedVisit }], and the total.
export async function teamMembers(email, projectCode = 'E2E-001') {
  const me = await profileOf(email);
  const teamId = me.team?.id ?? me.team ?? me.roles?.[0]?.team;
  const r = await fetch(`${BASE}/projects/${await projectId(projectCode)}/teams/${teamId}/members-filed?page=1&limit=200`, {
    headers: { Authorization: `Bearer ${await apiToken(email)}` },
  }).then((x) => x.json());
  const members = r.data ?? [];
  return { members, total: r.total ?? r.meta?.total ?? members.length };
}

// A barcode that already exists on the server (for duplicate tests).
export async function existingBarcode(projectCode = 'E2E-001', email = 'e2e-collector2@example.com') {
  const r = await call('GET', `/projects/${await projectId(projectCode)}/samples?page=1&limit=5`, { token: await apiToken(email) });
  const arr = Array.isArray(r) ? r : r.items ?? r.data ?? [];
  const b = arr.find((s) => s.barcode)?.barcode;
  if (b) return b;
  // Brand-new database (every CI run): no sample exists until some visit test has passed in the same shard, so
  // visit-negative depended on test order. Make one through the API: a site, its first round submitted with one sample.
  const site = await createSite({ name: uniqueName('Seed sample'), projectCode });
  const round = (await siteVisits(site, email))[0];
  if (!round) throw new Error('Could not seed a sample: the new site has no planned visit');
  const [barcode] = await submitVisitAs(email, site, round, { barcodes: [`SEED${Date.now().toString(36).toUpperCase()}`] });
  return barcode;
}

// The id of a sample type by name (e.g. "Air"), from the server's list of
// sample types (GET /sample-type) - not from leftover samples.
async function sampleTypeId(name, email = 'e2e-collector2@example.com') {
  if (!cache[`st:${name}`]) {
    const r = await call('GET', '/sample-type?page=1&limit=200', { token: await apiToken(email) });
    const arr = Array.isArray(r) ? r : r.items ?? r.data ?? [];
    const hit = arr.find((t) => t.name === name);
    if (!hit) throw new Error(`Sample type "${name}" not found (GET /sample-type)`);
    cache[`st:${name}`] = hit.id;
  }
  return cache[`st:${name}`];
}

// ANOTHER collector submits a visit (round) of the site, exactly as the app
// does on Submit (PUT /projects/:p/visits/:v/submit-visit) - used to play
// "the second collector / the second phone" in two-person tests.
// Returns the barcodes sent.
export async function submitVisitAs(email, site, visit, { barcodes, sampleType = 'Air', disease = 'AI', comment = 'submitted by the API (other collector)' }) {
  const me = await profileOf(email);
  const now = new Date().toISOString();
  const body = {
    visitData: {
      siteId: site.id,
      projectId: site.projectId,
      teamId: me.team?.id ?? me.roles?.[0]?.team?.id,
      visitedBy: [me.id],
      isCompleted: true,
      visitStatus: 'completed',
      visitedAt: now,
      visitStartedAt: now,
      photos: [],
      comment,
    },
    samples: await Promise.all(barcodes.map(async (barcode) => ({
      replicates: 'not collected',
      barcode,
      diseases: [(await diseaseIds())[disease]],
      sampleType: await sampleTypeId(sampleType),
      collectedBy: me.id,
      quantity: 1,
      unit: 'mL (millilitre)',
      comment,
    }))),
  };
  await call('PUT', `/projects/${site.projectId}/visits/${visit.id}/submit-visit`, { token: await apiToken(email), body });
  return barcodes;
}

export const uniqueName = (label) =>`Auto ${label} ${Date.now().toString(36).toUpperCase()}`;
