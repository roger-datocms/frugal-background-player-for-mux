// Measures how soon a hero video starts with each engine, from navigation to the first frame and to playback. The
// page holds one `priority` hero; the browser cache is off, so every run downloads the element, its engine, the
// playlists and the first segment again. Runs alternate between engines, so both see the same network.
// Chromium only: it needs DevTools network and CPU throttling.
//   npm run measure-start                       7 runs per engine and profile
//   npm run measure-start -- --runs 15          more runs
//   npm run measure-start -- --id <playback-id>  another public Mux video
import { chromium } from '@playwright/test';
import { VIDEOS } from '../test/videos.ts';

const valueOf = (flag) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const RUNS = Number(valueOf('--runs') ?? 7);
const PLAYBACK_ID = valueOf('--id') ?? VIDEOS.loop;
const ORIGIN = 'http://localhost:4173';
const ENGINES = ['hls.js', 'micro'];
/** Chrome DevTools presets, and a CPU slowdown like a mid-range phone's. */
const PROFILES = [
  { name: 'Fast 4G, 4× CPU slowdown', latency: 60, megabits: 9, cpu: 4 },
  { name: 'Slow 4G, 4× CPU slowdown', latency: 150, megabits: 1.6, cpu: 4 },
];

const pageHtml = (engine) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>html, body { margin: 0; } background-player { display: block; width: 100vw; height: 100vh; }</style>
    ${engine === 'micro' ? '<script type="module" src="/dist/standalone/micro.js"></script>' : ''}
    <script type="module" src="/dist/standalone/background-player.js"></script>
  </head>
  <body>
    <background-player priority playback-id="${PLAYBACK_ID}" engine="${engine}"></background-player>
    <script>
      const element = document.querySelector('background-player');
      element.addEventListener('statechange', (event) => {
        if (event.detail.state === 'playing' && !window.playingAt) window.playingAt = performance.now();
      });
      // The video sits in the element's shadow root, out of reach of a document observer: check every frame.
      const watch = () => {
        if ((element.video?.readyState ?? 0) >= 2) window.firstFrameAt = performance.now();
        else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    </script>
  </body>
</html>`;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

const browser = await chromium.launch();
const results = [];
for (const profile of PROFILES) {
  const times = Object.fromEntries(ENGINES.map((engine) => [engine, { frame: [], playing: [], scriptBytes: [] }]));
  for (let run = 0; run < RUNS; run += 1) {
    for (const engine of run % 2 ? [...ENGINES].reverse() : ENGINES) {
      const context = await browser.newContext({ viewport: { width: 400, height: 800 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await page.route(`${ORIGIN}/start.html`, (route) => route.fulfill({ contentType: 'text/html', body: pageHtml(engine) }));
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      const throughput = (profile.megabits * 1_000_000) / 8;
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: profile.latency, downloadThroughput: throughput, uploadThroughput: throughput / 4 });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
      await page.goto(`${ORIGIN}/start.html`);
      await page.waitForFunction(() => window.playingAt && window.firstFrameAt, null, { timeout: 120_000 });
      const measured = await page.evaluate(() => ({
        frame: window.firstFrameAt,
        playing: window.playingAt,
        scriptBytes: performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/dist/')).reduce((sum, entry) => sum + entry.encodedBodySize, 0),
        engine: document.querySelector('background-player').stats?.engine,
      }));
      if (measured.engine !== engine) throw new Error(`asked for ${engine}, played with ${measured.engine}`);
      times[engine].frame.push(measured.frame);
      times[engine].playing.push(measured.playing);
      times[engine].scriptBytes.push(measured.scriptBytes);
      await context.close();
    }
  }
  for (const engine of ENGINES) {
    const { frame, playing, scriptBytes } = times[engine];
    results.push({ profile: profile.name, engine, firstFrameMs: Math.round(median(frame)), playingMs: Math.round(median(playing)), scriptKB: Math.round(median(scriptBytes) / 1024), runs: RUNS });
  }
  console.table(results.filter((result) => result.profile === profile.name));
}
await browser.close();
console.log(JSON.stringify(results));
