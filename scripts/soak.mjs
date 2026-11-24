// Plays real Mux loops for a long time and checks that nothing goes wrong slowly: the playhead keeps moving, a kept
// loop makes no requests after its first pass, and the player never stalls for long.
//   npx tsx scripts/soak.mjs [--minutes 10] [--engine micro] [--browser webkit]
import { chromium, firefox, webkit } from '@playwright/test';
import { VIDEOS } from '../test/videos.ts';

const valueOf = (flag, fallback) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const MINUTES = Number(valueOf('--minutes', 10));
const ENGINE = valueOf('--engine', 'micro');
const BROWSER = valueOf('--browser', 'chromium');
const IDS = [VIDEOS.short, VIDEOS.loop, VIDEOS.minute, VIDEOS.portrait];

const browser = await { chromium, firefox, webkit }[BROWSER].launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
const requests = [];
page.on('request', (request) => {
  if (/\.mux\.com\//.test(request.url())) requests.push({ at: Date.now(), url: request.url() });
});
await page.goto('http://localhost:4173/test/pages/blank.html');
await page.evaluate(([ids, engine]) => {
  for (const [index, id] of ids.entries()) {
    const element = document.createElement('background-player');
    element.id = `v${index}`;
    element.setAttribute('playback-id', id);
    element.setAttribute('engine', engine);
    element.style.cssText = `display:block;position:absolute;left:${(index % 2) * 640}px;top:${Math.floor(index / 2) * 360}px;width:620px;height:340px`;
    const waits = [];
    element.addEventListener('statechange', (event) => {
      if (event.detail.state === 'error') waits.push('error');
    });
    Object.assign(element, { waits });
    document.body.append(element);
  }
}, [IDS, ENGINE]);

const read = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('background-player')].map((element) => ({
      id: element.getAttribute('playback-id'),
      state: element.state,
      time: element.video?.currentTime ?? 0,
      engine: element.stats?.engine,
      segments: element.stats?.segments,
      isFullyBuffered: element.stats?.isFullyBuffered,
      errors: element.waits.length,
    })),
  );

const started = Date.now();
let previous = await read();
const frozen = new Map();
let problems = 0;
while (Date.now() - started < MINUTES * 60_000) {
  await page.waitForTimeout(5000);
  const now = await read();
  for (const [index, video] of now.entries()) {
    if (video.state === 'playing' && video.time === previous[index].time) frozen.set(video.id, (frozen.get(video.id) ?? 0) + 1);
    if (video.errors || video.engine !== ENGINE) {
      problems += 1;
      console.log('problem', video);
    }
  }
  previous = now;
}
const final = await read();
const segmentRequests = requests.filter((request) => /\/v1\/chunk\//.test(request.url)).length;
const lastRequest = requests.length ? Math.round((requests[requests.length - 1].at - started) / 1000) : null;
console.log(JSON.stringify({ browser: BROWSER, engine: ENGINE, minutes: MINUTES, segmentRequests, lastRequestAtSeconds: lastRequest, frozenChecks: Object.fromEntries(frozen), problems, final }, null, 1));
await browser.close();
process.exitCode = problems ? 1 : 0;
