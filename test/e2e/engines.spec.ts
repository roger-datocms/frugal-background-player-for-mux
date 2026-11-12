import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, snapshot, waitForState, waitForTime } from './helpers';

test('the micro engine hands a stream it can\'t play to hls.js', async ({ page }) => {
  // A discontinuity: hls.js handles it, the micro engine doesn't.
  await page.route('**/fallback/index.m3u8', (route) =>
    route.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      body: ['#EXTM3U', '#EXT-X-TARGETDURATION:5', '#EXTINF:5,', '/test/fixtures/loop30/v0/seg0.ts', '#EXT-X-DISCONTINUITY', '#EXTINF:5,', '/test/fixtures/loop30/v0/seg1.ts', '#EXT-X-ENDLIST'].join('\n'),
    }),
  );
  await openPage(page);
  // Real pages fall back; only this test's own hook is strict when the suite runs with ENGINE set.
  await page.evaluate(() => Object.assign((globalThis as { BACKGROUND_PLAYER_TEST?: object }).BACKGROUND_PLAYER_TEST ?? {}, { isStrict: false }));
  const id = await addVideo(page, { src: '/fallback/index.m3u8', engine: 'micro', priority: true });
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 1);
  const { stats, events } = await snapshot(page, id);
  // The next engine in line: hls.js, or native HLS where hls.js can't run.
  expect(['hls.js', 'native']).toContain(stats?.engine);
  expect(events.some((event) => event.startsWith('error: '))).toBe(false);
});

test('engine="micro" plays a stream the micro engine supports, without hls.js', async ({ page }) => {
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
