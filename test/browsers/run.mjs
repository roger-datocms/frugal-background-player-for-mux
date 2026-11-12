#!/usr/bin/env node
// Checks the element in the browsers people really use, through WebDriver. Playwright's WebKit and Firefox are
// patched builds without the real browsers' media stacks, so this script drives the installed browsers.
//
//   node test/browsers/run.mjs                              Safari on macOS
//   node test/browsers/run.mjs --ios [--udid <simulator>]   Safari in the iOS Simulator
//   node test/browsers/run.mjs --browser firefox [--headed] Firefox on macOS (headless unless --headed)
//   node test/browsers/run.mjs --android                    Chrome on a running Android emulator or device
//   node test/browsers/run.mjs --android --browser firefox  Firefox on a running Android emulator or device
//   add --engine micro                                      to check the micro engine strictly (no fallback)
//   add --engine micro --fallback                           to let it fall back to the next engine, as on real pages
//
// One-time setup for Safari: `sudo safaridriver --enable` in Terminal, then Safari → Settings → Developer → Allow
// remote automation. --ios also needs Xcode with an iOS Simulator runtime. Keep the Safari window visible while it
// runs: Safari suspends video in hidden windows.
// One-time setup for Firefox: install Firefox and geckodriver (`brew install geckodriver`).
// --android needs `adb` (on the PATH or in $ANDROID_HOME/platform-tools) and one device listed by `adb devices`;
// pick one of several with --serial. Chrome also needs a chromedriver of the device's Chrome version, on the PATH
// or in $CHROMEDRIVER. Firefox for Android must be installed on the device (package org.mozilla.firefox).
// Exit code 0 when every check passes, 1 otherwise.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const isIos = args.includes('--ios');
const isAndroid = args.includes('--android');
const browser = args.includes('--browser') ? args[args.indexOf('--browser') + 1] : isAndroid ? 'chrome' : 'safari';
if (!['safari', 'firefox', 'chrome'].includes(browser)) throw new Error(`Unknown browser "${browser}": use safari, firefox or chrome.`);
if (browser === 'chrome' && !isAndroid) throw new Error('Chrome on the desktop is covered by the Playwright tests; use --android.');
if (browser === 'safari' && isAndroid) throw new Error('Use --browser chrome or --browser firefox with --android.');
const ENGINE = args.includes('--engine') ? args[args.indexOf('--engine') + 1] : null;
const PORT = 4173;
// Below 5060: fetch refuses that port and a few above it.
const DRIVER_PORT = 4723 + Math.floor(Math.random() * 300);
const XCODE = '/Applications/Xcode.app/Contents/Developer';
const FIXTURE = '/test/fixtures/loop30/master.m3u8';
/** The 10.7 s video of the DatoCMS test project (test/videos.ts). */
const MUX_ID = '4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const simctl = (...simctlArgs) => spawnSync('xcrun', ['simctl', ...simctlArgs], { encoding: 'utf8', env: { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? XCODE } });

/** The simulator to use: --udid, else a booted iPhone, else the newest available iPhone, booted now. */
const pickSimulator = () => {
  const list = simctl('list', 'devices', 'available', '--json');
  if (list.status !== 0) throw new Error(`simctl failed: ${list.stderr.trim()}`);
  const devices = Object.entries(JSON.parse(list.stdout).devices)
    .filter(([runtime]) => runtime.includes('iOS'))
    .flatMap(([, entries]) => entries)
    .filter((device) => device.name.startsWith('iPhone'));
  const requested = args.includes('--udid') ? args[args.indexOf('--udid') + 1] : null;
  const device = requested ? devices.find((entry) => entry.udid === requested) : (devices.find((entry) => entry.state === 'Booted') ?? devices.at(-1));
  if (!device) throw new Error('No iPhone simulator found.');
  if (device.state !== 'Booted') simctl('bootstatus', device.udid, '-b');
  return device;
};

const ADB = process.env.ANDROID_HOME ? `${process.env.ANDROID_HOME}/platform-tools/adb` : 'adb';
const adb = (...adbArgs) => spawnSync(ADB, adbArgs, { encoding: 'utf8' });

/** The Android device to use: --serial, else the only one connected. Makes the test server reachable on it. */
const pickAndroidDevice = () => {
  const list = adb('devices');
  if (list.status !== 0) throw new Error('adb not found: put it on the PATH or set ANDROID_HOME.');
  const serials = list.stdout.split('\n').slice(1).map((line) => line.split('\t')).filter(([, state]) => state === 'device').map(([serial]) => serial);
  const serial = args.includes('--serial') ? args[args.indexOf('--serial') + 1] : serials[0];
  if (!serial || !serials.includes(serial)) throw new Error('No Android device or emulator is connected (see `adb devices`).');
  // The page loads from localhost, which is a secure context; forward the device's port to this machine's server.
  adb('-s', serial, 'reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  const release = adb('-s', serial, 'shell', 'getprop', 'ro.build.version.release').stdout.trim();
  const model = adb('-s', serial, 'shell', 'getprop', 'ro.product.model').stdout.trim();
  return { serial, name: `${model}, Android ${release}` };
};

const server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], { stdio: 'ignore', env: { ...process.env, PORT: String(PORT) } });
const DRIVERS = {
  safari: ['safaridriver', '-p', String(DRIVER_PORT)],
  firefox: ['geckodriver', '--port', String(DRIVER_PORT)],
  chrome: [process.env.CHROMEDRIVER ?? 'chromedriver', `--port=${DRIVER_PORT}`],
};
const driver = spawn(DRIVERS[browser][0], DRIVERS[browser].slice(1), { stdio: 'ignore' });
driver.on('error', () => {});
const call = async (method, path, body) => {
  const response = await fetch(`http://localhost:${DRIVER_PORT}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const { value } = await response.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
};

let session = null;
let failures = 0;
const check = (label, isOk, detail) => {
  if (!isOk) failures += 1;
  console.log(`${isOk ? '✓' : '✗'} ${label}${detail ? `  (${detail})` : ''}`);
};
/** Reports a check that does not apply to this browser. */
const skip = (label, reason) => console.log(`- ${label}  (skipped: ${reason})`);
const NATIVE_REASON = 'native HLS, where the browser decides what to load';

try {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await fetch(`http://localhost:${DRIVER_PORT}/status`).then(() => true, () => false)) break;
    await wait(300);
  }
  const device = isIos ? pickSimulator() : null;
  const android = isAndroid ? pickAndroidDevice() : null;
  // geckodriver clears Firefox's app data for each session, so its welcome screen would cover every page.
  // The `performancetest` extra is the switch Mozilla's own performance tests use to skip that screen.
  const firefoxOptions = android
    ? {
        androidPackage: 'org.mozilla.firefox',
        androidDeviceSerial: android.serial,
        androidIntentArguments: ['-a', 'android.intent.action.VIEW', '-d', 'about:blank', '--ez', 'performancetest', 'true'],
      }
    : { args: args.includes('--headed') ? ['-no-remote'] : ['-headless', '-no-remote'] };
  const capabilities =
    browser === 'firefox'
      ? { browserName: 'firefox', 'moz:firefoxOptions': firefoxOptions }
      : browser === 'chrome'
        ? { browserName: 'chrome', 'goog:chromeOptions': { androidPackage: 'com.android.chrome', androidDeviceSerial: android.serial } }
        : device
          ? { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': device.udid }
          : { browserName: 'safari' };
  session = await call('POST', '/session', { capabilities: { alwaysMatch: capabilities } });
  const base = `/session/${session.sessionId}`;
  const run = (script, scriptArgs = []) => call('POST', `${base}/execute/sync`, { script, args: scriptArgs });
  await call('POST', `${base}/timeouts`, { script: 30_000 });
  console.log(`${session.capabilities.browserName} ${session.capabilities.browserVersion}${device ? ` on ${device.name} (iOS Simulator)` : android ? ` on ${android.name}` : ' on macOS'}\n`);

  const READ = `const element = document.getElementById(arguments[0]); const video = element.video; return { state: element.state, stats: element.stats, paused: video ? video.paused : null, time: video ? video.currentTime : 0, isHidden: document.hidden };`;
  const read = (id) => run(READ, [id]);
  const until = async (id, predicate, timeout = 25_000) => {
    const deadline = Date.now() + timeout;
    let last = await read(id);
    while (!predicate(last) && Date.now() < deadline) {
      await wait(250);
      last = await read(id);
    }
    return last;
  };
  const add = (attributes, top) =>
    run(
      `const element = document.createElement('background-player');
       element.id = 'video-' + (document.querySelectorAll('background-player').length + 1);
       for (const [name, value] of Object.entries(arguments[0])) element.setAttribute(name, value);
       if (arguments[2]) element.setAttribute('engine', arguments[2]);
       element.setAttribute('style', 'position: absolute; left: 0; top: ' + arguments[1] + 'px; width: 100%; aspect-ratio: 16 / 9;');
       document.body.style.minHeight = (arguments[1] + 5000) + 'px';
       document.body.append(element);
       return element.id;`,
      [attributes, top, ENGINE],
    );

  await call('POST', `${base}/url`, { url: `http://localhost:${PORT}/test/pages/blank.html` });
  await wait(1500);
  if (ENGINE) await run('globalThis.BACKGROUND_PLAYER_TEST = { engine: arguments[0], isStrict: arguments[1] };', [ENGINE, !args.includes('--fallback')]);
  const viewport = await run('return { height: innerHeight, isHidden: document.hidden, mediaSource: "MediaSource" in window ? "MediaSource" : "ManagedMediaSource" in window ? "ManagedMediaSource" : "none" };');
  console.log(`Viewport ${viewport.height} px high, ${viewport.mediaSource}${viewport.isHidden ? ', WINDOW HIDDEN: playback checks may fail' : ''}\n`);

  // 1. A local stream 1.5 viewports below the fold: preloads one segment, then plays when scrolled to.
  const top = Math.round(viewport.height * 2.5);
  const below = await add({ src: FIXTURE, buffer: '5' }, top);
  const preloaded = await until(below, (now) => now.stats?.engine === 'native' || (now.state === 'paused' && now.stats?.bufferedAhead > 4));
  // Browsers without usable Media Source Extensions (iPhones before iOS 17.1) play through the native fallback.
  const isNative = preloaded.stats?.engine === 'native';
  console.log(`Engine: ${preloaded.stats?.engine}\n`);
  // Firefox's WebDriver runs scripts in a sandbox, so the strict test hook may not reach the page; check the result.
  if (ENGINE && !args.includes('--fallback')) check(`plays with the ${ENGINE} engine`, preloaded.stats?.engine === ENGINE, `engine ${preloaded.stats?.engine}`);
  if (isNative) skip('preloads one segment while off-screen and paused', NATIVE_REASON);
  else check('preloads one segment while off-screen and paused', preloaded.state === 'paused' && preloaded.stats?.bufferedAhead > 4 && preloaded.stats?.bufferedAhead < 6 && preloaded.time < 0.2, `state ${preloaded.state}, ${preloaded.stats?.bufferedAhead?.toFixed(1)} s buffered`);
  await run('scrollTo(0, arguments[0])', [top - 40]);
  const playing = await until(below, (now) => now.state === 'playing' && now.time > 3);
  check('plays when scrolled into view', playing.state === 'playing' && playing.time > 3, `state ${playing.state}, t=${playing.time.toFixed(1)}`);
  if (isNative) skip('buffers at most two segments ahead with buffer="5"', NATIVE_REASON);
  else check('buffers at most two segments ahead with buffer="5"', playing.stats?.bufferedAhead <= 10.5, `${playing.stats?.bufferedAhead?.toFixed(1)} s ahead`);
  await run('scrollTo(0, 0)');
  const pausedAgain = await until(below, (now) => now.state === 'paused');
  check('pauses when scrolled out of view', pausedAgain.state === 'paused', `state ${pausedAgain.state}`);

  // 2. A real Mux stream, visible at once: plays, with a loop kept whole in memory.
  const hero = await add({ 'playback-id': MUX_ID, priority: '' }, 0);
  const muxPlaying = await until(hero, (now) => now.state === 'playing' && now.time > 2, 40_000);
  check('plays a Mux playback ID', muxPlaying.state === 'playing' && muxPlaying.time > 2, `state ${muxPlaying.state}, t=${muxPlaying.time.toFixed(1)}, ${muxPlaying.stats?.height}p of max ${muxPlaying.stats?.capHeight}p`);
  if (isNative) {
    skip('stops the loader once the loop is complete', NATIVE_REASON);
    skip('downloads nothing more over the next loop pass', NATIVE_REASON);
    await wait(14_000);
    const later = await read(hero);
    check('still plays after the loop restarted', later.state === 'playing', `state ${later.state}`);
  } else {
    const complete = await until(hero, (now) => now.stats?.isFullyBuffered === true, 30_000);
    check('stops the loader once the loop is complete', complete.stats?.isFullyBuffered === true, `${complete.stats?.segments} segments, ${((complete.stats?.bytes ?? 0) / 1e6).toFixed(1)} MB`);
    const segmentsBefore = complete.stats?.segments;
    await wait(14_000);
    const later = await read(hero);
    check('downloads nothing more over the next loop pass', later.stats?.segments === segmentsBefore && later.state === 'playing', `${later.stats?.segments} segments, state ${later.state}`);
  }

  // 3. Far away: the player stays by default, and goes with `unload-margin`.
  await run('scrollTo(0, arguments[0])', [Math.round(viewport.height * 9)]);
  await wait(3000);
  const kept = await read(hero);
  check('keeps the player far from the viewport', kept.state === 'paused' && kept.stats !== null, `state ${kept.state}`);
  await run(`document.getElementById(arguments[0]).setAttribute('unload-margin', '300%')`, [hero]);
  const gone = await until(hero, (now) => now.state === 'idle');
  check('with unload-margin, destroys the player far from the viewport', gone.state === 'idle' && gone.stats === null, `state ${gone.state}`);
} catch (error) {
  failures += 1;
  console.error(error.message);
  if (!session && browser === 'safari') console.error('Enable remote automation: `sudo safaridriver --enable` in Terminal, then Safari → Settings → Developer → Allow remote automation.');
  if (!session && browser === 'firefox') console.error('Install Firefox and geckodriver (`brew install geckodriver`).');
} finally {
  if (session) await call('DELETE', `/session/${session.sessionId}`).catch(() => {});
  driver.kill();
  server.kill();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
