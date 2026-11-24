// Real-device check used for docs/reports/2026-11-11-micro-engine.md. It needs a BrowserStack account, BrowserStack
// Local and the test server on port 4173. BROWSERSTACK_LIB names a module that exports `launch` (Playwright on a
// BrowserStack device), `launchWebDriver`, `startBrowserStackLocal` and `finishBrowserStack`; ours isn't public.
// SCRATCH names a folder for the session videos. Then:
//   DEVICES='[{"device":"iPhone 17 Pro","osVersion":"26"}]' node docs/reports/micro-engine-devices.mjs
// A target with `browser` runs through WebDriver: `samsung` (Samsung Internet) or `chromium` (Chrome on iOS).

// Real-device check of <background-player engine="micro"> on BrowserStack.
// The local test server (port 4173) serves the build and the fixtures through BrowserStack Local; Mux streams come
// from Mux directly.
const { finishBrowserStack, launch, launchWebDriver, startBrowserStackLocal } = await import(process.env.BROWSERSTACK_LIB);

const SCRATCH = process.env.SCRATCH ?? '/tmp';
const ORIGIN = 'http://bs-local.com:4173';
const ENGINE = process.env.ENGINE ?? 'micro';
const MUX_ID = '4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK';
const DEVICES = JSON.parse(process.env.DEVICES ?? '[]');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const checkDevice = async (target, tunnel) => {
  const label = `${target.device} ${target.osVersion}${target.browser ? ` ${target.browser}` : ''}`;
  const results = [];
  const check = (name, isOk, detail) => {
    results.push({ name, isOk, detail });
    console.log(`[${label}] ${isOk ? '✓' : '✗'} ${name} (${detail})`);
  };
  const name = `micro engine: ${label}`;
  const run = target.browser ? await launchWebDriver({ ...target, name, tunnel }) : await launch({ browserstack: { ...target, name, tunnel } });
  const { page } = run;
  try {
    await page.goto(`${ORIGIN}/test/pages/blank.html`);
    await page.waitForFunction(() => customElements.get('background-player') !== undefined, null, { timeout: 30_000 });
    await page.evaluate((engine) => Object.assign(globalThis, { BACKGROUND_PLAYER_TEST: { engine } }), ENGINE);
    const info = await page.evaluate(() => ({ ua: navigator.userAgent, height: innerHeight, mse: 'ManagedMediaSource' in window ? 'ManagedMediaSource' : 'MediaSource' in window ? 'MediaSource' : 'none' }));
    console.log(`[${label}] ${info.mse}, viewport ${info.height}px, ${info.ua}`);

    const add = (attributes, top) =>
      page.evaluate(
        ([attributes, top, engine]) => {
          const element = document.createElement('background-player');
          element.id = `video-${document.querySelectorAll('background-player').length + 1}`;
          for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
          element.setAttribute('engine', engine);
          element.setAttribute('style', `position:absolute;left:0;top:${top}px;width:100%;aspect-ratio:16/9`);
          const errors = [];
          element.addEventListener('error', (event) => errors.push(event.detail.reason));
          Object.assign(element, { errors });
          document.body.style.minHeight = `${top + 8000}px`;
          document.body.append(element);
          return element.id;
        },
        [attributes, top, ENGINE],
      );
    const read = (id) =>
      page.evaluate((id) => {
        const element = document.getElementById(id);
        const video = element.video;
        return { state: element.state, stats: element.stats, time: video ? video.currentTime : 0, errors: element.errors };
      }, id);
    const until = async (id, predicate, timeout = 30_000) => {
      const deadline = Date.now() + timeout;
      let last = await read(id);
      while (!predicate(last) && Date.now() < deadline) {
        await wait(500);
        last = await read(id);
      }
      return last;
    };
    const scrollTo = (y) => page.evaluate((y) => window.scrollTo(0, y), y);

    // 1. A local TS stream 2.5 viewports down: preloads one segment, plays when reached, pauses when left.
    const top = Math.round(info.height * 2.5);
    const below = await add({ src: '/test/fixtures/loop30/master.m3u8', buffer: '5' }, top);
    const preloaded = await until(below, (now) => now.stats?.engine === 'native' || (now.state === 'paused' && now.stats?.bufferedAhead > 4));
    if (info.mse === 'none') {
      // Without Media Source Extensions the element plays natively, and the browser controls the downloads.
      check('uses native HLS without Media Source Extensions', preloaded.stats?.engine === 'native', `engine ${preloaded.stats?.engine}`);
      await scrollTo(top - 40);
      const playing = await until(below, (now) => now.state === 'playing' && now.time > 3);
      check('plays when scrolled into view', playing.state === 'playing' && playing.time > 3, `${playing.state}, t=${playing.time.toFixed(1)}`);
      throw Object.assign(new Error('done'), { isDone: true });
    }
    check('uses the micro engine', preloaded.stats?.engine === ENGINE, `engine ${preloaded.stats?.engine}`);
    check('preloads one segment off screen', preloaded.state === 'paused' && preloaded.stats?.bufferedAhead > 4 && preloaded.stats?.bufferedAhead < 6 && preloaded.time < 0.2, `${preloaded.state}, ${preloaded.stats?.bufferedAhead?.toFixed(1)} s buffered`);
    await scrollTo(top - 40);
    const playing = await until(below, (now) => now.state === 'playing' && now.time > 3);
    check('plays when scrolled into view', playing.state === 'playing' && playing.time > 3, `${playing.state}, t=${playing.time.toFixed(1)}`);
    check('buffers at most two segments ahead with buffer=5', playing.stats?.bufferedAhead <= 10.5, `${playing.stats?.bufferedAhead?.toFixed(1)} s ahead`);
    await scrollTo(0);
    const paused = await until(below, (now) => now.state === 'paused');
    check('pauses when scrolled away', paused.state === 'paused', paused.state);

    // 2. A real DatoCMS (Mux Plus, MPEG-TS) video at the top: plays, keeps the loop, downloads nothing more.
    const hero = await add({ 'playback-id': MUX_ID, priority: '' }, 0);
    const heroPlaying = await until(hero, (now) => now.state === 'playing' && now.time > 2, 45_000);
    check('plays a DatoCMS Mux video', heroPlaying.state === 'playing' && heroPlaying.time > 2, `${heroPlaying.state}, t=${heroPlaying.time.toFixed(1)}, ${heroPlaying.stats?.height}p`);
    const complete = await until(hero, (now) => now.stats?.isFullyBuffered === true, 40_000);
    check('stops the loader once the loop is complete', complete.stats?.isFullyBuffered === true, `${complete.stats?.segments} segments`);
    const before = complete.stats?.segments;
    await wait(14_000);
    const later = await read(hero);
    check('downloads nothing over the next pass, and keeps playing', later.stats?.segments === before && later.state === 'playing', `${later.stats?.segments} segments, ${later.state}, t=${later.time.toFixed(1)}`);

    // 3. Holes between segments (0.2 s and 0.8 s): plays across them.
    await page.evaluate(() => document.querySelectorAll('background-player').forEach((element) => element.remove()));
    const gaps = await add({ src: '/test/fixtures/gap15/master.m3u8', priority: '' }, 0);
    const pastGaps = await until(gaps, (now) => now.time > 12, 40_000);
    check('plays across holes of 0.2 and 0.8 s', pastGaps.time > 12 && pastGaps.state === 'playing', `${pastGaps.state}, t=${pastGaps.time.toFixed(1)}`);

    // 4. A 45 s loop too big to keep: wraps, and downloads each segment at most twice.
    await page.evaluate(() => document.querySelectorAll('background-player').forEach((element) => element.remove()));
    const big = await add({ src: '/test/fixtures/long45/master.m3u8', priority: '', 'max-loop-memory': '0.01', buffer: '10' }, 0);
    await until(big, (now) => now.state === 'playing');
    await page.evaluate((id) => (document.getElementById(id).video.playbackRate = 2), big);
    const nearEnd = await until(big, (now) => now.time > 40, 60_000);
    const wrapped = await until(big, (now) => now.time > 1 && now.time < 15, 30_000);
    check('wraps a loop too big to keep', nearEnd.time > 40 && wrapped.time < 15 && wrapped.state === 'playing', `t=${wrapped.time.toFixed(1)}, ${wrapped.state}`);
    check('downloads each of its 9 segments at most twice', (wrapped.stats?.segments ?? 99) <= 18, `${wrapped.stats?.segments} downloads`);

    const errors = await page.evaluate(() => [...document.querySelectorAll('background-player')].flatMap((element) => element.errors));
    check('reports no errors', errors.length === 0, errors.join('; ') || 'none');
  } catch (error) {
    if (!error.isDone) check('script ran', false, error.message.slice(0, 200));
  }
  const isPassed = results.every((result) => result.isOk);
  const failed = results.filter((result) => !result.isOk).map((result) => result.name);
  const slug = label.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  const { sessionUrl } = await finishBrowserStack(run, { isPassed, reason: isPassed ? 'all checks passed' : failed.join('; '), video: `${SCRATCH}/device-${ENGINE}-${slug}.mp4` }).catch((error) => ({ sessionUrl: `finish failed: ${error.message}` }));
  return { label, isPassed, results, sessionUrl };
};

const tunnel = await startBrowserStackLocal();
try {
  const outcomes = await Promise.all(DEVICES.map((target) => checkDevice(target, tunnel)));
  console.log(JSON.stringify(outcomes.map(({ label, isPassed, results }) => ({ label, isPassed, failed: results.filter((r) => !r.isOk).map((r) => `${r.name}: ${r.detail}`) })), null, 1));
} finally {
  tunnel.stop();
}
