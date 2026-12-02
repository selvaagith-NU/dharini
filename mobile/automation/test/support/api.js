// Talks to the Dharini API directly, to CHECK what the app really saved.
//
// Why: the app works offline. When it thinks it has no internet, a new site
// is stored on the phone and STILL shows up in the Sites list - so "it is in
// the list" does not prove it reached the server. Tests use these helpers to
// confirm the server has it.
//
// E2E_API      the API the app talks to (default: the local e2e backend)
// TEST_OTP     login code for test users (fixed code on the e2e backend)

const BASE = process.env.E2E_API || 'http://127.0.0.1:4100';
const tokens = new Map();
const projectIds = new Map();

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> HTTP ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

// The API wraps lists in different shapes; get the array out.
function list(r) {
  const d = r?.data ?? r;
  if (Array.isArray(d)) return d;
  for (const k of ['items', 'data', 'rows', 'results', 'sites']) if (Array.isArray(d?.[k])) return d[k];
  return [];
}

// Forget cached logins (after the test backend's signing secret changed -
// test/support/session.js).
export function clearTokens() {
  tokens.clear();
}

// The server allows 10 login calls a minute per client (ThrottlerModule
// ttl 60 s, limit 10; one login = 2 calls). When the limit is hit, wait the
// minute out instead of failing the test.
export async function apiToken(email) {
  if (!tokens.has(email)) {
    for (let attempt = 0; ; attempt++) {
      try {
        await call('POST', '/auth/login-with-email', { body: { email } });
        const r = await call('POST', '/auth/verify-otp', { body: { email, otp: Number(process.env.TEST_OTP) } });
        tokens.set(email, r.data.accessToken);
        break;
      } catch (e) {
        if (!/HTTP 429/.test(e.message) || attempt >= 3) throw e;
        console.log(`[login] ${email}: login limit reached - waiting 61 s`);
        await new Promise((r) => setTimeout(r, 61000));
      }
    }
  }
  return tokens.get(email);
}

async function projectId(email, code) {
  const key = `${email}|${code}`;
  if (!projectIds.has(key)) {
    const projects = list(await call('GET', '/projects?page=1&limit=100', { token: await apiToken(email) }));
    const p = projects.find((x) => x.code === code);
    if (!p) throw new Error(`Project ${code} not visible to ${email}`);
    projectIds.set(key, p.id);
  }
  return projectIds.get(key);
}

// The site with exactly this name on the SERVER, or undefined.
export async function findSite({ email, projectCode, name }) {
  const token = await apiToken(email);
  const id = await projectId(email, projectCode);
  const sites = list(await call('GET', `/projects/${id}/sites?search=${encodeURIComponent(name)}`, { token }));
  return sites.find((s) => s.name === name);
}

// Wait (up to `timeout`) until the server has the site; return it.
export async function waitForSiteOnServer({ email, projectCode, name, timeout = 30000 }) {
  let site;
  await browser.waitUntil(async () => (site = await findSite({ email, projectCode, name })) !== undefined, {
    timeout,
    interval: 2000,
    timeoutMsg: `Site "${name}" did not reach the server within ${timeout / 1000}s (only saved on the phone?)`,
  });
  return site;
}

// The sample with exactly this barcode on the SERVER, or undefined.
export async function findSampleByBarcode({ email, projectCode, barcode }) {
  const token = await apiToken(email);
  const id = await projectId(email, projectCode);
  const r = await call('GET', `/projects/${id}/samples?search=${encodeURIComponent(barcode)}&page=1&limit=20`, { token });
  return list(r).find((s) => s.barcode === barcode);
}

// Wait until the server has a sample with this barcode; return it.
export async function waitForSampleOnServer({ email, projectCode, barcode, timeout = 30000 }) {
  let sample;
  await browser.waitUntil(async () => (sample = await findSampleByBarcode({ email, projectCode, barcode })) !== undefined, {
    timeout,
    interval: 2000,
    timeoutMsg: `Sample "${barcode}" did not reach the server within ${timeout / 1000}s`,
  });
  return sample;
}
