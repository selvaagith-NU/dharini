// Seeds the ISOLATED automation backend with the data the mobile tests need.
//
//   node seed.mjs
//
// Creates (idempotent - safe to run more than once):
//
//   Workspace "Legacy Workspace" (already exists)
//     E2E-001  E2E Automation Project      <- e2e-collector (ONLY this project)
//     E2E-002  E2E Second Project
//   Workspace "E2E Second Workspace"
//     E2E-003  E2E Other Workspace Project
//
//   e2e-multi is a collector in ALL THREE projects (two workspaces), so the
//   app shows its workspace / project selection step when that user logs in.
//
//   E2E-001 also has a collector-admin (e2e-cadmin) and two more collectors
//   (e2e-collector2, e2e-collector3), so site forms have several collectors
//   to choose from and role differences can be tested.
//
// Only talks to the e2e backend (http://127.0.0.1:4100). With
// ALLOW_FIXED_OTP=true every login code is 123456.

const BASE = process.env.E2E_API || 'http://127.0.0.1:4100';
const OTP = Number(process.env.E2E_OTP || 123456);

const ADMIN_EMAIL = 'e2e-admin@example.com';
const LEGACY_WORKSPACE = 'Legacy Workspace';
const SECOND_WORKSPACE = 'E2E Second Workspace';

const PROJECTS = [
  { name: 'E2E Automation Project', code: 'E2E-001', workspace: LEGACY_WORKSPACE, lead: 'e2e-lead@example.com' },
  { name: 'E2E Second Project', code: 'E2E-002', workspace: LEGACY_WORKSPACE, lead: 'e2e-lead2@example.com' },
  { name: 'E2E Other Workspace Project', code: 'E2E-003', workspace: SECOND_WORKSPACE, lead: 'e2e-lead3@example.com' },
];

// role: 'collector' (field user) or 'collector-admin' (field user who can also
// add / edit / remove team members in the app's Team tab). Both roles can
// create sites, visits and samples - see backend/src/seeder/data.ts.
const COLLECTORS = [
  { email: 'e2e-collector@example.com', firstName: 'E2E', lastName: 'Collector', role: 'collector', projects: ['E2E-001'] },
  { email: 'e2e-multi@example.com', firstName: 'E2E', lastName: 'Multi', role: 'collector', projects: ['E2E-001', 'E2E-002', 'E2E-003'] },
  { email: 'e2e-cadmin@example.com', firstName: 'E2E', lastName: 'CollectorAdmin', role: 'collector-admin', projects: ['E2E-001'] },
  { email: 'e2e-collector2@example.com', firstName: 'E2E', lastName: 'CollectorTwo', role: 'collector', projects: ['E2E-001'] },
  { email: 'e2e-collector3@example.com', firstName: 'E2E', lastName: 'CollectorThree', role: 'collector', projects: ['E2E-001'] },
  // Logs in by PHONE (the app looks users up by their contact number).
  { email: 'e2e-phone@example.com', firstName: 'E2E', lastName: 'Phone', role: 'collector', projects: ['E2E-001'], phone: '9000000001' },
  // ONLY for the "5 wrong codes -> locked for 15 minutes" test, so the lock
  // never blocks the users the other tests need.
  { email: 'e2e-lockout@example.com', firstName: 'E2E', lastName: 'Lockout', role: 'collector', projects: ['E2E-001'] },
];

// Refuse to run against anything that is not this machine.
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(BASE)) {
  throw new Error(`Refusing to seed ${BASE}: only a local e2e backend is allowed.`);
}

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) throw new Error(`${method} ${path} -> HTTP ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return json;
}

// Pull the array out of the different response shapes the API uses.
const list = (r) => {
  const d = r?.data ?? r;
  if (Array.isArray(d)) return d;
  for (const k of ['items', 'data', 'rows', 'results']) if (Array.isArray(d?.[k])) return d[k];
  return [];
};

async function login(email) {
  await api('POST', '/auth/login-with-email', { body: { email } });
  const r = await api('POST', '/auth/verify-otp', { body: { email, otp: OTP } });
  return r.data.accessToken;
}

const token = await login(ADMIN_EMAIL);
console.log('✓ logged in as the e2e admin');

const [diseases, surveillanceTypes, roles] = await Promise.all([
  api('GET', '/disease', { token }).then(list),
  api('GET', '/surveillance-type', { token }).then(list),
  api('GET', '/roles', { token }).then(list),
]);
const roleIds = {};
for (const name of ['collector', 'collector-admin']) {
  const role = roles.find((r) => r.name === name);
  if (!role) throw new Error(`Role "${name}" missing - has the backend finished starting?`);
  roleIds[name] = role.id;
}

// --- workspaces -------------------------------------------------------------
async function ensureWorkspace(name) {
  const existing = list(await api('GET', '/workspaces', { token })).find((w) => w.name === name);
  if (existing) return existing;
  const created = await api('POST', '/workspaces', { token, body: { name } });
  console.log(`✓ created workspace "${name}"`);
  return created.data ?? created;
}

// --- projects ---------------------------------------------------------------
async function findProjectByCode(code) {
  return list(await api('GET', '/projects', { token })).find((p) => p.code === code);
}

async function ensureProject(def, workspace) {
  let project = await findProjectByCode(def.code);
  if (project) {
    console.log(`• project ${def.code} already exists`);
  } else {
    const created = await api('POST', '/projects', {
      token,
      body: {
        name: def.name,
        code: def.code,
        workspaceId: workspace.id,
        diseases: diseases.map((d) => d.id),
        surveillanceTypes: surveillanceTypes.map((s) => s.id),
        regions: [],
        teams: [{ teamName: `${def.code} Team`, email: def.lead, firstName: 'E2E', lastName: 'Lead', isProjectViewer: false }],
      },
    });
    project = created.data ?? created;
    console.log(`✓ created project ${def.code} in "${def.workspace}"`);
  }
  const detail = await api('GET', `/projects/${project.id}`, { token });
  const pd = detail.data ?? detail;
  let teamId = pd.teams?.[0]?.id;
  if (!teamId) {
    const teams = list(await api('GET', `/projects/${project.id}/teams`, { token }));
    teamId = teams[0]?.id;
  }
  if (!teamId) throw new Error(`Could not find the team of project ${def.code}`);
  return { ...def, id: project.id, teamId };
}

const workspaces = {
  [LEGACY_WORKSPACE]: await ensureWorkspace(LEGACY_WORKSPACE),
  [SECOND_WORKSPACE]: await ensureWorkspace(SECOND_WORKSPACE),
};

const projects = {};
for (const def of PROJECTS) projects[def.code] = await ensureProject(def, workspaces[def.workspace]);

// --- collectors -------------------------------------------------------------
for (const c of COLLECTORS) {
  for (const code of c.projects) {
    const p = projects[code];
    try {
      await api('POST', `/projects/${p.id}/teams/${p.teamId}/member`, {
        token,
        body: { project: p.id, email: c.email, firstName: c.firstName, lastName: c.lastName, role: roleIds[c.role] },
      });
      console.log(`✓ ${c.email} -> ${code} (${c.role})`);
    } catch (e) {
      if (/already|exist|duplicate/i.test(String(e.message))) console.log(`• ${c.email} already in ${code}`);
      else throw e;
    }
  }
}

// --- species (the clinical sample form's "Species" list) --------------------
// Staging has these; a fresh database has none, which leaves the clinical
// form with "No options available".
const SPECIES = [
  { name: 'Cattle', emojiIcon: '🐄', abbreviation: 'CA', diseaseShortNames: ['FMD', 'LSD'] },
  { name: 'Buffalo', emojiIcon: '🐃', abbreviation: 'BU', diseaseShortNames: ['FMD', 'LSD'] },
  { name: 'Chicken', emojiIcon: '🐔', abbreviation: 'CH', diseaseShortNames: ['AI'] },
  { name: 'Duck', emojiIcon: '🦆', abbreviation: 'DU', diseaseShortNames: ['AI'] },
];
const existingSpecies = list(await api('GET', '/species?page=1&limit=200', { token }));
for (const sp of SPECIES) {
  if (existingSpecies.some((x) => x.name === sp.name)) {
    console.log(`• species ${sp.name} already exists`);
  } else {
    await api('POST', '/species', { token, body: { ...sp, active: true } });
    console.log(`✓ species ${sp.name} (${sp.diseaseShortNames.join(', ')})`);
  }
}

// --- phone numbers (only the super admin may set them) ---------------------
const withPhone = COLLECTORS.filter((c) => c.phone);
if (withPhone.length) {
  const users = list(await api('GET', '/users?page=1&limit=500', { token }));
  for (const c of withPhone) {
    const u = users.find((x) => x.email === c.email);
    if (!u) throw new Error(`User ${c.email} not found to set the phone number`);
    if (u.contactNumber === c.phone) {
      console.log(`• ${c.email} already has phone ${c.phone}`);
    } else {
      await api('PATCH', `/users/${u.id}`, { token, body: { contactNumber: c.phone } });
      console.log(`✓ ${c.email} phone -> ${c.phone}`);
    }
  }
}

console.log(`\nDone. Every user logs in with code ${OTP}.`);
for (const c of COLLECTORS) console.log(`  ${c.email}${c.phone ? ` / ${c.phone}` : ''}  -> ${c.projects.join(', ')}  [${c.role}]`);
