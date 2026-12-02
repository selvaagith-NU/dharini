import { loginAs } from '../flows/login.flow.js';
import { resetApp } from '../support/app.js';

// Checks the reusable loginAs() helper that later tests (sites, visits,
// samples) use as setup. Each test starts from a freshly reset app.
const OTP = process.env.TEST_OTP;

describe('loginAs helper', () => {
  before(() => {
    if (!OTP) throw new Error('TEST_OTP is not set. Fill it in mobile/automation/.env');
  });

  beforeEach(async () => {
    await resetApp();
  });

  it('single-project user: goes straight to Welcome, then Home (no project selection)', async () => {
    const result = await loginAs({ email: 'e2e-collector@example.com', otp: OTP });

    expect(result.sawProjectSelection).toBe(false);
    expect(result.sawWelcome).toBe(true);
  });

  it('multi-project user: picks the requested project, then Welcome, then Home', async () => {
    const result = await loginAs({ email: 'e2e-multi@example.com', otp: OTP, projectCode: 'E2E-002' });

    expect(result.sawProjectSelection).toBe(true);
    expect(result.sawWelcome).toBe(true);
  });

  it('multi-project user without a projectCode fails with a clear message', async () => {
    await expect(loginAs({ email: 'e2e-multi@example.com', otp: OTP })).rejects.toThrow(/projectCode/);
  });
});
