// Measures video bytes downloaded by Mux Player and by <smarter-background-video> in three visitor scenarios.
// Chromium, 2× screen, browser cache off (so every re-request counts), real Mux streams from www.datocms.com.
//   npm run compare
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';

const BASE = 'http://localhost:4173/test/pages/compare.html';
/** 61.7 s, up to 1656×1080. */
const MINUTE = '41n005I01cshC02vPeSunBhVOYGomfIUOd02';
/** 26.5 s, up to 1728×1080. */
const LOOP = '5Tz902WgAavFoB025U5eNZ5fHubUk6tzwa';
const VIEWPORT = { width: 1280, height: 720 };

const SCENARIOS = [
  {
    name: 'A visitor watches a 62 s hero for 5 s, then scrolls on',
    id: MINUTE,
    top: 0,
    run: async (page) => {
      await page.waitForTimeout(5000);
      await page.evaluate(() => window.scrollTo(0, 1500));
      await page.waitForTimeout(15_000);
    },
  },
  {
    name: 'A 62 s video sits five screens down; the visitor never scrolls',
    id: MINUTE,
    top: VIEWPORT.height * 5,
    run: async (page) => {
      await page.waitForTimeout(10_000);
    },
  },
  {
    name: 'A 26 s loop plays for 80 s (three passes)',
    id: LOOP,
    top: 0,
    run: async (page) => {
      await page.waitForTimeout(80_000);
    },
  },
];

const measure = async (browser, player, scenario) => {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const segments = new Set();
  let bytes = 0;
  let count = 0;
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (/\.mux\.com\/v1\/chunk\//.test(request.url)) segments.add(requestId);
  });
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    if (!segments.has(requestId)) return;
    bytes += encodedDataLength;
    count += 1;
  });
  await page.goto(`${BASE}?player=${player}&id=${scenario.id}&top=${scenario.top}`);
  await scenario.run(page);
  await context.close();
  return { megabytes: bytes / 1_000_000, count };
};

const server = spawn(process.execPath, ['test/server.mjs'], { stdio: 'ignore' });
await new Promise((resolve) => setTimeout(resolve, 1000));
const browser = await chromium.launch();
console.log('| Scenario | Mux Player 3.14.1 | smarter-background-video |');
console.log('|---|---|---|');
for (const scenario of SCENARIOS) {
  const [mux, smarter] = await Promise.all([measure(browser, 'mux', scenario), measure(browser, 'smarter', scenario)]);
  const cell = ({ megabytes, count }) => `${megabytes.toFixed(1)} MB (${count} segments)`;
  console.log(`| ${scenario.name} | ${cell(mux)} | ${cell(smarter)} |`);
}
await browser.close();
server.kill();
