// Measures the streaming time billed (see delivery.mjs) and the megabytes downloaded, for Mux Player and for
// <frugal-background-player>, in three visitor scenarios.
// Chromium, 2× screen, browser cache off (so every re-request counts), real Mux streams from www.datocms.com.
//   npm run compare
import { chromium } from '@playwright/test';
import { trackDelivery } from './delivery.mjs';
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
  const delivery = trackDelivery(cdp);
  await page.goto(`${BASE}?player=${player}&id=${scenario.id}&top=${scenario.top}`);
  await scenario.run(page);
  await context.close();
  const { bytes, segments, seconds, unknown } = delivery.totals();
  if (unknown) console.error(`${unknown} segment(s) had no known duration`);
  return { megabytes: bytes / 1_000_000, count: segments, seconds };
};

const server = spawn(process.execPath, ['test/server.mjs'], { stdio: 'ignore' });
await new Promise((resolve) => setTimeout(resolve, 1000));
const browser = await chromium.launch();
const players = ['mux', 'smarter'];
console.log(`| Scenario | Mux Player 3.14.1 | frugal-background-player |`);
console.log(`|---|${players.map(() => '---').join('|')}|`);
const cell = ({ megabytes, count, seconds }) => `${seconds.toFixed(0)} s billed, ${megabytes.toFixed(1)} MB (${count} segments)`;
for (const scenario of SCENARIOS) {
  const results = await Promise.all(players.map((player) => measure(browser, player, scenario)));
  console.log(`| ${scenario.name} | ${results.map(cell).join(' | ')} |`);
}
await browser.close();
server.kill();
