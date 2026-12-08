// Emulator health check, run before every spec file (wdio beforeSession) -
// BEFORE Appium connects. Added 2026-11-30 after an overloaded emulator
// crashed Android's system service and left a "System UI isn't responding"
// dialog over the app: every later spec then failed at login with confusing
// errors. This puts the phone back in a known state, or fails with ONE clear
// message.
//
//  - Android fully booted
//  - "… isn't responding" dialogs: tap "Wait"
//  - load settled (the emulator is slow right after a reboot)
//  - airplane mode OFF, screen size / density reset (in case an offline or
//    phone-size test was interrupted), sound muted
import { execFileSync } from 'node:child_process';

const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], { encoding: 'utf8', timeout: 30000 }).trim();
const shell = (...a) => adb('shell', ...a);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The phone's NORMAL screen. Locally: the emulator's own size (reset). On CI, scripts/ci-run-e2e.sh sets
// NORMAL_WM_SIZE=720x1600 / NORMAL_WM_DENSITY=280 (same 411 dp layout as a pixel_6, half the drawing work). A plain
// `wm size reset` here undid that before every spec (found 7 Dec 2026 while preparing the run after #9).
export function normalScreen(sh = shell) {
  const size = process.env.NORMAL_WM_SIZE;
  const density = process.env.NORMAL_WM_DENSITY;
  sh('wm', 'size', size || 'reset');
  sh('wm', 'density', density || 'reset');
}

function load() {
  try { return parseFloat(shell('cat', '/proc/loadavg').split(' ')[0]); } catch { return 99; }
}

function anrDialogShown() {
  // `dumpsys window` (not "window windows" - that one has no mCurrentFocus line)
  try { return /Not Responding/i.test(shell('dumpsys', 'window').split('\n').filter((l) => l.includes('mCurrentFocus')).join(' ')); } catch { return false; }
}

function tapWait() {
  try {
    shell('uiautomator', 'dump', '/sdcard/health.xml');
    const xml = shell('cat', '/sdcard/health.xml');
    const m = xml.match(/text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (m) {
      const [x, y] = [(+m[1] + +m[3]) >> 1, (+m[2] + +m[4]) >> 1];
      shell('input', 'tap', String(x), String(y));
      return true;
    }
  } catch { /* dump can fail while the UI is busy - try again next round */ }
  return false;
}

// Android's own services (package manager, window manager, input...). On 3 Dec 2026 (CI run #9) the emulator
// lost ALL of them ("cmd: Can't find service: package") and never came back: every later spec failed in seconds.
// `service check` answers "Service X: found" / "not found" without needing those services itself.
function systemServicesAlive() {
  try {
    return ['package', 'window', 'input'].every((s) => { const r = shell('service', 'check', s); return /: found/.test(r) && !/not found/.test(r); });
  } catch { return false; }
}

function waitForBoot(start, maxWaitMs, log) {
  while (Date.now() - start < maxWaitMs) {
    let booted = '';
    try { booted = shell('getprop', 'sys.boot_completed'); } catch { /* adb not ready */ }
    if (booted === '1') return true;
    log('waiting for Android to finish booting…');
    sleep(5000);
  }
  return false;
}

// "… isn't responding" / "… keeps stopping" dialogs are hidden altogether (Settings.Global.HIDE_ERROR_DIALOGS): the
// hung app just carries on. Run #15 (7 Dec 2026): the HOME SCREEN app (com.google.android.apps.nexuslauncher) hung right
// after boot (load 19-25) and its ANR dialog stayed for the WHOLE hour in shards 2, 3 and 6 - "Wait" closed it, the
// launcher was still hung, and a new dialog came 5 s later (logcat). Every spec failed on a covered Login screen.
function hideErrorDialogs() {
  try { shell('settings', 'put', 'global', 'hide_error_dialogs', '1'); } catch { /* ignore */ }
}

// The app named in "Application Not Responding: <package>" (null if none). Force-stopping it ends the hang; Android
// restarts the launcher by itself.
function anrPackage() {
  try {
    const m = shell('dumpsys', 'window').match(/mCurrentFocus=.*Application Not Responding: ([\w.]+)/);
    return m ? m[1] : null;
  } catch { return null; }
}

function rebootEmulator(log, why) {
  log(`${why} - rebooting the emulator`);
  try { execFileSync('adb', ['-s', serial, 'reboot'], { timeout: 30000 }); } catch { /* adb may already be half dead */ }
  sleep(25000);
  try { execFileSync('adb', ['-s', serial, 'wait-for-device'], { timeout: 180000 }); } catch { /* checked below */ }
  if (!waitForBoot(Date.now(), 240000, log) || !systemServicesAlive()) {
    throw new Error('EMULATOR DEAD: Android did not come back healthy after a reboot');
  }
  hideErrorDialogs();
  normalScreenSafe();
  sleep(30000); // the first minute after a boot is slow
  log('emulator rebooted and healthy again');
}

function normalScreenSafe() {
  try { normalScreen(); } catch { /* ignore */ }
}

export function checkDevice({ maxWaitMs = 600000 } = {}) {
  const start = Date.now();
  const log = (s) => console.log(`[device] ${s}`);
  // 1. booted
  waitForBoot(start, maxWaitMs, log);
  // 1b. Android's services alive? If not, ONE reboot (the only way back), so the spec starts on a healthy phone
  if (!systemServicesAlive()) rebootEmulator(log, "Android's system services are gone (package / window / input)");
  hideErrorDialogs();
  // 2. known state
  try { shell('cmd', 'connectivity', 'airplane-mode', 'disable'); } catch { /* ignore */ }
  normalScreenSafe();
  try { shell('input', 'keyevent', '164'); } catch { /* mute */ }
  // location ON and the app allowed to use it (an interrupted FC-1 test
  // could have left it off / revoked)
  try { shell('cmd', 'location', 'set-location-enabled', 'true'); } catch { /* ignore */ }
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']) {
    try { shell('pm', 'grant', 'com.example.es_platform_mobile', `android.permission.${p}`); } catch { /* ignore */ }
  }
  // 3. no "not responding" dialog, load settled
  let l = load();
  let waitTaps = 0;
  let rebooted = false;
  while (Date.now() - start < maxWaitMs) {
    if (anrDialogShown()) {
      waitTaps += 1;
      if (waitTaps <= 3) {
        const pkg = anrPackage();
        log(`"isn't responding" dialog (${pkg || '?'}) - closing it and force-stopping the hung app (load ${l}, try ${waitTaps} of 3)`);
        tapWait();
        if (pkg) { try { shell('am', 'force-stop', pkg); } catch { /* ignore */ } }
        sleep(10000);
      } else if (!rebooted) {
        // "Wait" did not clear it (run #15: it never did) - a reboot is the only sure way back
        rebooted = true;
        rebootEmulator(log, `the "isn't responding" dialog is still there after 3 x Wait`);
      } else {
        break;
      }
    } else if ((l = load()) > 8) {
      log(`emulator busy (load ${l}) - waiting`);
      sleep(15000);
    } else {
      log(`ready (load ${l})`);
      return;
    }
  }
  throw new Error(`EMULATOR NOT HEALTHY after ${Math.round(maxWaitMs / 1000)} s (load ${load()}, dialog: ${anrDialogShown()}). Restart it: adb reboot`);
}
