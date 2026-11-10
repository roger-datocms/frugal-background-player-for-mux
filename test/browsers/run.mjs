#!/usr/bin/env node
// Checks the element in the browsers people really use, through WebDriver. Playwright's WebKit and Firefox are
// patched builds without the real browsers' media stacks, so this script drives the installed browsers.
//
//   node test/browsers/run.mjs                              Safari on macOS
//   node test/browsers/run.mjs --ios [--udid <simulator>]   Safari in the iOS Simulator
//   node test/browsers/run.mjs --browser firefox [--headed] Firefox on macOS (headless unless --headed)
//
// One-time setup for Safari: `sudo safaridriver --enable` in Terminal, then Safari → Settings → Developer → Allow
// remote automation. --ios also needs Xcode with an iOS Simulator runtime. Keep the Safari window visible while it
// runs: Safari suspends video in hidden windows.
// One-time setup for Firefox: install Firefox and geckodriver (`brew install geckodriver`).
// Exit code 0 when every check passes, 1 otherwise.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const isIos = args.includes('--ios');
const browser = args.includes('--browser') ? args[args.indexOf('--browser') + 1] : 'safari';
if (!['safari', 'firefox'].includes(browser)) throw new Error(`Unknown browser "${browser}": use safari or firefox.`);
const PORT = 4173;
const DRIVER_PORT = 4723 + Math.floor(Math.random() * 500);
const XCODE = '/Applications/Xcode.app/Contents/Developer';
const FIXTURE = '/test/fixtures/loop30/master.m3u8';
/** A public 10.7 s video from www.datocms.com. */
const MUX_ID = 'goGuGfWk00LaymzN28ox44TAz00xOxea8i';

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

const server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], { stdio: 'ignore', env: { ...process.env, PORT: String(PORT) } });
const driver = browser === 'firefox' ? spawn('geckodriver', ['--port', String(DRIVER_PORT)], { stdio: 'ignore' }) : spawn('safaridriver', ['-p', String(DRIVER_PORT)], { stdio: 'ignore' });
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
  const firefoxOptions = { args: args.includes('--headed') ? [] : ['-headless'] };
  const capabilities =
    browser === 'firefox'
      ? { browserName: 'firefox', 'moz:firefoxOptions': firefoxOptions }
      : device
        ? { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': device.udid }
        : { browserName: 'safari' };
  session = await call('POST', '/session', { capabilities: { alwaysMatch: capabilities } });
  const base = `/session/${session.sessionId}`;
  const run = (script, scriptArgs = []) => call('POST', `${base}/execute/sync`, { script, args: scriptArgs });
  await call('POST', `${base}/timeouts`, { script: 30_000 });
  console.log(`${session.capabilities.browserName} ${session.capabilities.browserVersion}${device ? ` on ${device.name} (iOS Simulator)` : ' on macOS'}\n`);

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
      `const element = document.createElement('smarter-background-video');
       element.id = 'video-' + (document.querySelectorAll('smarter-background-video').length + 1);
       for (const [name, value] of Object.entries(arguments[0])) element.setAttribute(name, value);
       element.setAttribute('style', 'position: absolute; left: 0; top: ' + arguments[1] + 'px; width: 100%; aspect-ratio: 16 / 9;');
       document.body.style.minHeight = (arguments[1] + 5000) + 'px';
       document.body.append(element);
       return element.id;`,
      [attributes, top],
    );

  await call('POST', `${base}/url`, { url: `http://localhost:${PORT}/test/pages/blank.html` });
  await wait(1500);
  const viewport = await run('return { height: innerHeight, isHidden: document.hidden, mediaSource: "MediaSource" in window ? "MediaSource" : "ManagedMediaSource" in window ? "ManagedMediaSource" : "none" };');
  console.log(`Viewport ${viewport.height} px high, ${viewport.mediaSource}${viewport.isHidden ? ', WINDOW HIDDEN: playback checks may fail' : ''}\n`);

  // 1. A local stream 1.5 viewports below the fold: preloads one segment, then plays when scrolled to.
  const top = Math.round(viewport.height * 2.5);
  const below = await add({ src: FIXTURE, buffer: '5' }, top);
  const preloaded = await until(below, (now) => now.stats?.engine === 'native' || (now.state === 'paused' && now.stats?.bufferedAhead > 4));
  // Browsers without usable Media Source Extensions (iPhones before iOS 17.1) play through the native fallback.
  const isNative = preloaded.stats?.engine === 'native';
  console.log(`Engine: ${preloaded.stats?.engine}\n`);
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

  // 3. Far away: the player is destroyed.
  await run('scrollTo(0, arguments[0])', [Math.round(viewport.height * 9)]);
  const gone = await until(hero, (now) => now.state === 'idle');
  check('destroys the player far from the viewport', gone.state === 'idle' && gone.stats === null, `state ${gone.state}`);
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
