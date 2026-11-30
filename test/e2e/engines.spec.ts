import { expect, test, type Page } from '@playwright/test';
import { addVideo, FIXTURES, openPage, shownError, snapshot, waitForState, waitForTime } from './helpers';

test('plays across a discontinuity', async ({ page }) => {
  await page.route('**/discontinuity/index.m3u8', (route) =>
    route.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      body: ['#EXTM3U', '#EXT-X-TARGETDURATION:5', '#EXTINF:5,', '/test/fixtures/loop30/v0/seg0.ts', '#EXT-X-DISCONTINUITY', '#EXTINF:5,', '/test/fixtures/short3/v0/seg0.ts', '#EXT-X-ENDLIST'].join('\n'),
    }),
  );
  await openPage(page);
  const id = await addVideo(page, { src: '/discontinuity/index.m3u8', priority: true });
  await waitForState(page, id, 'playing');
  // Past the switch from one encoding to the other at 5 s.
  await waitForTime(page, id, 6.5, 30_000);
  expect((await snapshot(page, id)).events.filter((event) => event.startsWith('error: '))).toEqual([]);
});

/**
 * Refuses the stream's segments to scripts, so hls.js fails, while the browser's own player, which requests media
 * itself, still gets them.
 */
const refuseSegmentsToScripts = async (page: Page): Promise<void> => {
  await page.route(/\/loop30\/v\d+\/seg\d+\.ts/, (route) =>
    ['xhr', 'fetch'].includes(route.request().resourceType()) ? route.fulfill({ status: 403, body: 'forbidden' }) : route.continue(),
  );
};

test('an engine that fails hands over only to the browser\'s own players, and debug says so', async ({ page }) => {
  test.skip(Boolean(process.env.ENGINE), 'checks the default engine');
  await refuseSegmentsToScripts(page);
  await openPage(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true, debug: true });
  await expect.poll(async () => (await snapshot(page, id)).events.find((event) => event.startsWith('debug: ')), { timeout: 20_000 }).toBeTruthy();
  const canPlayNatively = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '');
  // An HLS URL has no MP4 files, so native HLS is the only fallback, where the browser has it.
  await expect.poll(async () => (await snapshot(page, id)).state, { timeout: 20_000 }).toBe(canPlayNatively ? 'playing' : 'error');
  const { events, stats } = await snapshot(page, id);
  expect(events.filter((event) => event.startsWith('debug: '))).toEqual(
    canPlayNatively ? ['debug: fallback hls.js → native'] : ['debug: failure hls.js → null'],
  );
  if (canPlayNatively) expect(stats?.engine).toBe('native');
  // With debug, the reason shows even while a fallback plays.
  expect(await shownError(page, id)).toMatch(/hls\.js: .*403/);
});

test('without debug, a fallback plays silently, and only a total failure shows on the element', async ({ page }) => {
  test.skip(Boolean(process.env.ENGINE), 'checks the default engine');
  await refuseSegmentsToScripts(page);
  await openPage(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  const canPlayNatively = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '');
  await expect.poll(async () => (await snapshot(page, id)).state, { timeout: 20_000 }).toBe(canPlayNatively ? 'playing' : 'error');
  const { events } = await snapshot(page, id);
  expect(events.some((event) => event.startsWith('debug: '))).toBe(false);
  if (canPlayNatively) expect(await shownError(page, id)).toBeNull();
  else expect(await shownError(page, id)).toMatch(/^Background video error: hls\.js: .*403/);
});

test('hls.js comes with the element: a page plays without loading any other script', async ({ page }) => {
  test.skip(Boolean(process.env.ENGINE), 'checks the default engine');
  await openPage(page);
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(request.url());
  });
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  await waitForState(page, id, 'playing');
  expect((await snapshot(page, id)).stats?.engine).toBe('hls.js');
  expect(scripts).toEqual([]);
});
