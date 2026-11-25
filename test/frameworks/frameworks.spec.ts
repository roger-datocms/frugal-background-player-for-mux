import { expect, test, type Page } from '@playwright/test';
// @ts-expect-error: a plain ES module shared with the Node scripts of the suite.
import { APPS, selectedApps } from './apps.mjs';
import { useEngineUnderTest } from '../e2e/helpers';

// With ENGINE=native, every element in every app uses that engine. Each app imports the micro engine on one page only.
test.beforeEach(({ page }) => useEngineUnderTest(page));

type Reading = { state: string; time: number; isVideoPaused: boolean | null; hasPausedAttribute: boolean; readyState?: number; buffered?: string; stats?: unknown } | null;

/** Reads one element's state from the page. */
const read = (page: Page, id: string): Promise<Reading> =>
  page.evaluate((id) => {
    const element = document.getElementById(id) as (HTMLElement & { state: string; video: HTMLVideoElement | null; stats: unknown }) | null;
    if (!element) return null;
    return {
      state: element.state,
      time: element.video?.currentTime ?? 0,
      isVideoPaused: element.video?.paused ?? null,
      hasPausedAttribute: element.hasAttribute('paused') && element.getAttribute('paused') !== 'false',
      // For diagnosing a stall: what the video has, and what the engine thinks.
      readyState: element.video?.readyState,
      buffered: element.video ? Array.from({ length: element.video.buffered.length }, (_, index) => `${element.video!.buffered.start(index).toFixed(2)}-${element.video!.buffered.end(index).toFixed(2)}`).join(' ') : '',
      stats: element.stats,
    };
  }, id);

/** Waits until the element's reading matches. */
const expectReading = (page: Page, id: string, predicate: (reading: Reading) => boolean, message: string) =>
  expect(async () => {
    const reading = await read(page, id).catch(() => null);
    expect(predicate(reading), `${message}; last reading: ${JSON.stringify(reading)}`).toBe(true);
  }).toPass({ timeout: 30_000 });

/** Records console problems and video segment requests. */
const watch = (page: Page) => {
  const problems: string[] = [];
  const segments: string[] = [];
  page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('request', (request) => {
    if (/\.(ts|m4s)(\?|$)|\/v1\/chunk\//.test(request.url())) segments.push(request.url());
  });
  return { problems, segments };
};

/** Resolves to true when the page downloaded hls.js, whatever a bundler named its file. */
const watchForHls = (page: Page) => {
  const scripts: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') scripts.push(response.text().catch(() => ''));
  });
  // An event name that only hls.js contains.
  return async () => (await Promise.all(scripts)).some((text) => text.includes('hlsMediaAttaching'));
};

for (const name of selectedApps() as string[]) {
  const app = APPS[name];
  test(`${app.label}: a page that imports the micro engine plays with it`, async ({ page }) => {
    test.skip(Boolean(process.env.ENGINE), 'checks the engine the page chose');
    const { problems } = watch(page);
    const hasLoadedHls = watchForHls(page);
    await page.goto(`http://localhost:${app.port}${app.micro}`);
    await expectReading(page, 'hero', (now) => now?.state === 'playing' && now.time > 0.5, 'the hero plays');
    expect.soft((await read(page, 'hero'))?.stats, 'on the micro engine').toMatchObject({ engine: 'micro' });
    // Imported after the element, the micro engine still takes over, but the element may have fetched hls.js by then.
    if (!app.isMicroLate) expect.soft(await hasLoadedHls(), 'hls.js is never downloaded').toBe(false);
    expect(problems, 'no console errors or warnings').toEqual([]);
  });
  for (const [home, variant] of Object.entries(app.pages as Record<string, string>)) {
    test.describe(`${app.label}, ${variant}`, () => {
      const origin = `http://localhost:${app.port}`;

      test('production build: server HTML, playback, bindings and navigation', async ({ page }) => {
        const html = await (await page.request.get(`${origin}${home}`)).text();
        const serverTags = html.match(/<background-player[^>]*>/g) ?? [];
        expect.soft(serverTags.length, 'the server renders both tags').toBe(2);
        expect.soft(serverTags.every((tag) => tag.includes('playback-id=')), 'with their attributes').toBe(true);
        expect.soft(html.includes('<video'), 'and no shadow tree or player').toBe(false);

        const { problems, segments } = watch(page);
        const hasLoadedHls = watchForHls(page);
        await page.goto(`${origin}${home}`);
        await expectReading(page, 'hero', (now) => now?.state === 'playing' && now.time > 0.5, 'the hero plays after hydration');
        if (!process.env.ENGINE) expect.soft(await hasLoadedHls(), 'a page without the micro import loads hls.js').toBe(true);

        const overlay = await page.evaluate(() => {
          const overlay = document.getElementById('overlay');
          return { isChildOfHero: overlay?.parentElement?.id === 'hero', height: overlay?.getBoundingClientRect().height ?? 0, tags: document.querySelectorAll('background-player').length };
        });
        expect.soft(overlay, 'child content stays in place and visible').toMatchObject({ isChildOfHero: true, tags: 2 });
        expect.soft(overlay.height).toBeGreaterThan(0);

        await expectReading(page, 'below', (now) => now?.state === 'paused' && now.isVideoPaused === true && now.time < 0.2, 'the video below the fold preloads and stays paused');
        await expect.soft(page.locator('#states'), 'a statechange listener receives events').toContainText('playing');

        await page.click('#toggle');
        await expectReading(page, 'hero', (now) => now?.state === 'paused' && now.hasPausedAttribute && now.isVideoPaused === true, 'binding paused to true pauses');
        await page.click('#toggle');
        await expectReading(page, 'hero', (now) => now?.state === 'playing' && !now.hasPausedAttribute, 'binding paused to false resumes');

        await page.click('#to-other');
        await page.waitForSelector('#to-home');
        await page.waitForTimeout(500);
        const requestsAfterLeaving = segments.length;
        await page.waitForTimeout(2000);
        const left = await page.evaluate(() => ({ tags: document.querySelectorAll('background-player').length, videos: document.querySelectorAll('video').length }));
        expect.soft(left, 'navigating away removes the players').toEqual({ tags: 0, videos: 0 });
        expect.soft(segments.length - requestsAfterLeaving, 'and stops all downloads').toBe(0);

        await page.click('#to-home');
        await expectReading(page, 'hero', (now) => now?.state === 'playing' && now.time > 0.5, 'navigating back plays again');
        expect(problems, 'no console errors or warnings').toEqual([]);
      });

      // Frameworks report hydration mismatches only in development builds.
      test('dev server: playback, bindings and hydration', async ({ page, browserName }) => {
        test.skip(!app.dev, 'no dev server');
        test.skip(browserName !== 'chromium', 'one browser is enough for the dev server');
        const { problems } = watch(page);
        await page.goto(`http://localhost:${app.port + 1}${home}`);
        await expectReading(page, 'hero', (now) => now?.state === 'playing' && now.time > 0.5, 'the hero plays on the dev server');
        await page.click('#toggle');
        await expectReading(page, 'hero', (now) => now?.state === 'paused', 'binding paused works on the dev server');
        const mismatches = problems.filter((problem) => /hydrat|mismatch|did not match/i.test(problem));
        expect.soft(mismatches, 'hydration reports no mismatch').toEqual([]);
        expect(problems.filter((problem) => !mismatches.includes(problem)), 'no other console errors or warnings').toEqual([]);
      });
    });
  }
}
