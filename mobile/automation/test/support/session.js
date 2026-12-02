// Make every existing login invalid on the ISOLATED test backend - the same
// effect as a login (token) that has expired. Used by the session-expiry
// field-condition tests (FC-2).
//
// Logins last 7 days (backend auth.module.ts). A collector who works offline
// in the field for more than a week comes back with an expired login. We
// cannot wait 7 days, so the test backend is restarted with a different
// signing secret (docker compose override, existing image - NO rebuild, so it
// stays the staging backend), then restored to its own secret afterwards.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { clearTokens } from './api.js';

const DIR = path.resolve('e2e-backend');
const OVERRIDE = path.join(DIR, 'docker-compose.session-expiry.yml');
const BASE = process.env.E2E_API || 'http://127.0.0.1:4100';

function compose(...args) {
  execFileSync('docker', ['compose', '-p', 'dharini-e2e', '-f', path.join(DIR, 'docker-compose.yml'), ...args], {
    cwd: DIR, stdio: 'pipe', encoding: 'utf8', timeout: 180000,
  });
}

async function waitForApi(timeoutMs = 120000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const s = await fetch(`${BASE}/projects`).then((r) => r.status, () => 0);
    if (s === 401) return; // up (asks for a login)
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('Test backend did not come back within 2 minutes');
}

// Every login issued so far stops working (401).
export async function expireAllLogins() {
  fs.writeFileSync(OVERRIDE, `services:\n  backend:\n    environment:\n      JWT_SECRET: ${crypto.randomBytes(32).toString('hex')}\n`);
  compose('-f', OVERRIDE, 'up', '-d', '--no-deps', '--no-build', 'backend');
  clearTokens();
  await waitForApi();
}

// Back to the backend's own secret (from .env). Logins made in between stop
// working, so the tests' cached logins are cleared again.
export async function restoreLogins() {
  compose('up', '-d', '--no-deps', '--no-build', 'backend');
  if (fs.existsSync(OVERRIDE)) fs.unlinkSync(OVERRIDE);
  clearTokens();
  await waitForApi();
}
