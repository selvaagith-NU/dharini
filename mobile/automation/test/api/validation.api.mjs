// INPUT VALIDATION on the server - no emulator needed (added 2026-12-01).
//   npm run test:api
//
// The server is the last line of defence: the website and any other client
// can bypass the app's own checks. Boundary values, not single examples.
//
//  V1 pincode (Indian PIN = exactly 6 digits, first digit 1-9)
//     valid 560001 -> accepted (control: proves the request itself is fine)
//     KNOWN BUG F50: 5 digits, 7 digits, 8 digits, 000000, letters -> refused
//     with a 400 (letters today: 500 with the database error text)
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createSite, uniqueName } from '../support/fixtures.js';

process.env.TEST_OTP ??= '123456';

async function tryPincode(pinCode) {
  try {
    const site = await createSite({ name: uniqueName(`PIN ${pinCode}`), extra: { pinCode } });
    return { accepted: true, stored: site.pinCode };
  } catch (e) {
    return { accepted: false, status: Number((e.message.match(/HTTP (\d+)/) || [])[1]), error: e.message.slice(0, 140) };
  }
}

describe('V1 - pincode on Create Site (server)', () => {
  test('control: a valid 6-digit pincode (560001) is accepted and stored', async () => {
    const r = await tryPincode('560001');
    assert.ok(r.accepted, `valid pincode refused: ${r.error}`);
    assert.equal(String(r.stored), '560001');
  });

  for (const [what, pin] of [
    ['5 digits', '56000'],
    ['7 digits', '5600011'],
    ['8 digits', '56000123'],
    ['all zeros', '000000'],
    ['letters', 'ABC123'],
  ]) {
    test(`KNOWN BUG F50: a pincode of ${what} (${pin}) is refused`, async () => {
      const r = await tryPincode(pin);
      console.log(`[V1] pincode ${pin} (${what}): ${r.accepted ? `ACCEPTED, stored as ${JSON.stringify(r.stored)}` : `refused - ${r.error}`}`);
      assert.equal(r.accepted, false, `pincode ${pin} (${what}) was accepted and stored as ${JSON.stringify(r.stored)}`);
      // refused properly = a 400 validation message, not a 500 crash with database text
      assert.ok(r.status >= 400 && r.status < 500, `refused with ${r.status} instead of a 400 validation error: ${r.error}`);
    });
  }
});
