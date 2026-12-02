import LoginPage from '../pageobjects/login.page.js';
import OtpPage from '../pageobjects/otp.page.js';
import ProjectSelectPage from '../pageobjects/project-select.page.js';
import WelcomePage from '../pageobjects/welcome.page.js';
import HomePage from '../pageobjects/home.page.js';

// Login journey for a user who belongs to SEVERAL projects in TWO workspaces.
// Seeded by e2e-backend/seed.mjs:
//
//   Legacy Workspace        E2E-001 E2E Automation Project
//                           E2E-002 E2E Second Project
//   E2E Second Workspace    E2E-003 E2E Other Workspace Project
//
// Steps run in order in ONE app session.
const EMAIL = process.env.TEST_MULTI_EMAIL || 'e2e-multi@example.com';

describe('Multi-project login journey', () => {
  before(() => {
    if (!process.env.TEST_OTP) throw new Error('TEST_OTP is not set. Fill it in mobile/automation/.env');
  });

  it('step 1: asking for a code shows the verification screen', async () => {
    await LoginPage.requestOtpWithEmail(EMAIL);
    await expect(OtpPage.heading).toBeDisplayed();
  });

  it('step 2: a correct code shows every workspace and project to choose from', async () => {
    await OtpPage.enterCodeAndSubmit(process.env.TEST_OTP);

    await expect(ProjectSelectPage.heading).toBeDisplayed();

    await expect(ProjectSelectPage.workspaceHeader('Legacy Workspace')).toBeDisplayed();
    await expect(ProjectSelectPage.workspaceHeader('E2E Second Workspace')).toBeDisplayed();

    await expect(ProjectSelectPage.projectCard('E2E-001')).toBeDisplayed();
    await expect(ProjectSelectPage.projectCard('E2E-002')).toBeDisplayed();
    await expect(ProjectSelectPage.projectCard('E2E-003')).toBeDisplayed();
  });

  it('step 3: choosing a project in the second workspace opens that project\'s welcome screen', async () => {
    await ProjectSelectPage.selectProject('E2E-003');

    await expect(WelcomePage.projectName('E2E Other Workspace Project')).toBeDisplayed();
    await expect(WelcomePage.roleText).toBeDisplayed();
    await expect(WelcomePage.getStartedButton).toBeDisplayed();
  });

  it('step 4: "Get Started" opens the home screen', async () => {
    await WelcomePage.tapGetStarted();
    await expect(HomePage.homeTab).toBeDisplayed();
    await expect(HomePage.addVisitButton).toBeDisplayed();
  });
});
