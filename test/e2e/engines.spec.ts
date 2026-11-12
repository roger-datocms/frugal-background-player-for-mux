import { expect, test } from '@playwright/test';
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

test('engine="micro" plays without loading hls.js', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(request.url());
  });
  await openPage(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, engine: 'micro', priority: true });
  await waitForState(page, id, 'playing');
  expect((await snapshot(page, id)).stats?.engine).toBe('micro');
  expect(scripts.some((url) => /\/hls-[A-Z0-9]+\.js$/.test(url))).toBe(false);
});

test('an engine never hands a stream to another one: what it can\'t play, it shows as an error', async ({ page }) => {
  await page.route('**/live/index.m3u8', (route) =>
    route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: ['#EXTM3U', '#EXT-X-TARGETDURATION:5', '#EXTINF:5,', '/test/fixtures/loop30/v0/seg0.ts'].join('\n') }),
  );
  await openPage(page);
  const id = await addVideo(page, { src: '/live/index.m3u8', engine: 'micro', priority: true });
  await waitForState(page, id, 'error');
  expect(await shownError(page, id)).toMatch(/^Background video error: micro: unsupported stream: live stream/);
  expect((await snapshot(page, id)).stats).toBeNull();
});
