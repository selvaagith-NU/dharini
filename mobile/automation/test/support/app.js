// Helpers for controlling the app itself (not a particular screen).

export const APP_ID = 'com.example.es_platform_mobile';

// Runtime permissions the app asks for. We grant them up front so Android's
// own pop-ups ("Allow Dharini to access this device's location?") never block
// a test - Appium cannot see inside those system dialogs.
const PERMISSIONS = [
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.CAMERA',
];

export async function grantPermissions() {
  await driver.execute('mobile: changePermissions', {
    appPackage: APP_ID,
    action: 'grant',
    permissions: PERMISSIONS,
  });
}

// Android sometimes shows "<some app> isn't responding" (Close app / Wait) over
// our app - typically right after the emulator boots and is still busy. It is
// not our app's fault, but it covers the screen, so tap "Wait" and carry on.
// Returns true if a dialog was dismissed.
export async function dismissSystemDialogs() {
  const wait = await $('android=new UiSelector().resourceId("android:id/aerr_wait")');
  if (await wait.isExisting()) {
    console.log('[app] Android "isn\'t responding" dialog found - tapping Wait');
    await wait.click();
    return true;
  }
  return false;
}

// Put the app back to a brand-new install state: stop it, wipe its data
// (this logs the user out and also revokes permissions), grant the permissions
// again, and start it on the login screen.
// Use it in beforeEach() so every test starts from the same place.
export async function resetApp() {
  await driver.terminateApp(APP_ID);
  await driver.execute('mobile: clearApp', { appId: APP_ID });
  await grantPermissions();
  await driver.activateApp(APP_ID);
}
