// Helpers that reach into the LOCAL e2e backend (Docker on this machine).
// They refuse to run against any other server: staging / live must never be
// touched this way.
import { execFileSync } from 'node:child_process';

const API = process.env.E2E_API || 'http://127.0.0.1:4100';
export const isLocalBackend = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(API);

function requireLocal(what) {
  if (!isLocalBackend) throw new Error(`${what} only works against the local e2e backend, not ${API}`);
}

// Remove the "5 wrong codes" lock for one email/phone (stored in Redis).
export function clearOtpLock(contact) {
  requireLocal('clearOtpLock');
  execFileSync('docker', ['exec', 'dharini-e2e-redis', 'redis-cli', 'DEL', `otp-attempts:${contact}`]);
}

// The API allows 10 login requests per minute from one address (all tests
// share this machine's address). Wait for a fresh minute before a test that
// needs several login requests in a row.
export async function waitForFreshRateLimitWindow() {
  console.log('[backend] waiting 61s for a fresh login rate-limit window');
  await browser.pause(61000);
}
