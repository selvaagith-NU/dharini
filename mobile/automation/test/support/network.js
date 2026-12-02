// Switch the emulator's network off / on, like a collector losing signal in
// the field. Uses airplane mode through adb (Appium itself talks to the
// emulator over adb, so the test keeps running while the phone is offline).
import { execFileSync } from 'node:child_process';

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' });

export async function goOffline() {
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable');
  await browser.pause(3000);
}

export async function goOnline() {
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable');
  // wifi / data come back a few seconds after airplane mode is switched off
  await browser.pause(8000);
}

// The app's own banner while it believes it is offline.
export const offlineBanner = () => $('android=new UiSelector().descriptionContains("working offline")');

export async function waitForOfflineBanner(timeout = 30000) {
  await offlineBanner().waitForExist({ timeout, timeoutMsg: 'The app did not show "You are working offline"' });
}

// Always leave the phone online (call in after/afterEach).
export function ensureOnline() {
  try {
    adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable');
  } catch {
    /* already online */
  }
}
