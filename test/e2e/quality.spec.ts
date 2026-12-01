import { expect, test, type Page } from '@playwright/test';
import { addVideo, cacheable, deliveries, FIXTURES, openPage, scrollTo, snapshot, trackLongestStall, trackSegments, VIEWPORT_HEIGHT, waitForPreload, waitForState, waitForTime, type SegmentRequest } from './helpers';

/** `v0` is the lowest rendition of every fixture. */
const renditionsOf = (segments: { rendition: string }[]): string[] => [...new Set(segments.map((segment) => segment.rendition))];

/** Each distinct segment requested, as `rendition/index`, in order. A browser-cache hit repeats a request. */
const distinct = (segments: SegmentRequest[]): string[] => [...new Set(segments.map((segment) => `${segment.rendition}/${segment.index}`))];

/** Serves the segments matching `pattern` throttled to `kbps`, as a slow connection would. */
const throttle = (page: Page, pattern: RegExp, kbps: number) =>
  page.route(pattern, (route) => {
    const url = new URL(route.request().url());
    return route.continue({ url: `${url.origin}/slow/${kbps}${url.pathname.replace(/^\/cached/, '')}` });
  });

test('with a known fast connection, plays the whole loop in the one rendition the box needs', async ({ page }) => {
  await openPage(page, { bandwidth: 50_000_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  expect(stats!.initialEstimate).toBe(50_000_000);
  await waitForTime(page, id, 8);
  expect(renditionsOf(segments)).toEqual(['v2']);
});

test('on a slow connection, stays at the rendition the connection sustains, and repairs nothing', async ({ page }) => {
  test.slow();
  // 400 kbit/s sustains v0 (0.22 Mbit/s) but not v1 (0.5 Mbit/s).
  await throttle(page, /\/v\d+\/seg\d+\.ts/, 400);
  await openPage(page, { bandwidth: 300_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing', 30_000);
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  await expect.poll(async () => (await snapshot(page, id)).stats?.isFullyBuffered, { timeout: 60_000 }).toBe(true);
  expect(distinct(segments)).toEqual(['v0/0', 'v0/1', 'v0/2', 'v0/3', 'v0/4', 'v0/5']);
  expect((await snapshot(page, id)).stats).toMatchObject({ height: 270, capHeight: 1080 });
});

test('on a moderate connection, a visible video starts with a lower rendition to start quickly', async ({ page }) => {
  await openPage(page, { bandwidth: 2_000_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  // The 1080p rendition (1.1 Mbit/s) plays on 2 Mbit/s, but its first segment would take over half its length.
  await expect.poll(() => segments.length).toBeGreaterThan(0);
  expect(segments[0]).toMatchObject({ rendition: 'v1', index: 0 });
});

test('on a moderate connection, an off-screen preload takes the rendition the box needs', async ({ page }) => {
  await openPage(page, { bandwidth: 2_000_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { top: VIEWPORT_HEIGHT * 2, style: 'width: 1200px; height: 675px;' });
  await waitForPreload(page, id);
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  await expect.poll(() => segments.length).toBeGreaterThan(0);
  expect(renditionsOf(segments)).toEqual(['v2']);
});

test('with an unknown connection, restarts a preload at the better rendition before anything played', async ({ page }) => {
  await openPage(page, { bandwidth: 'unknown' });
  const segments = trackSegments(page);
  const top = VIEWPORT_HEIGHT * 2;
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { top, style: 'width: 1200px; height: 675px;' });
  await waitForPreload(page, id);
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  expect(stats!.initialEstimate).toBeNull();
  // One blind first segment at the playlist's first rendition, then the same segment at the rendition the box needs.
  await expect.poll(() => segments.map((segment) => `${segment.rendition}/${segment.index}`)).toEqual(['v0/0', 'v2/0']);
  await page.waitForTimeout(1500);
  expect(segments).toHaveLength(2);
  // The restarted rendition starts a few frames after the first one; the paused video must still hold a frame.
  expect(await page.evaluate(() => document.querySelector('frugal-background-player')!.shadowRoot!.querySelector('video')!.readyState)).toBeGreaterThanOrEqual(2);

  await scrollTo(page, top - 20);
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 7);
  expect(renditionsOf(segments.slice(1))).toEqual(['v2']);
  expect((await snapshot(page, id)).currentTime).toBeGreaterThan(7);
});

test('a loop that started low converges once to the better rendition, then downloads nothing more', async ({ page }) => {
  test.slow();
  await openPage(page, { bandwidth: 'unknown' });
  const segments = trackSegments(page);
  const key = `converge-${test.info().project.name}-${Date.now()}`;
  const id = await addVideo(page, { src: cacheable(FIXTURES.loop10Cmaf, key), priority: true }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  const longestStall = await trackLongestStall(page, id);
  // A blind first segment, the rest at the better rendition, then the first segment again at that rendition, once.
  await expect.poll(() => distinct(segments), { timeout: 20_000 }).toEqual(['v0/0', 'v1/1', 'v1/0']);
  await expect.poll(async () => (await snapshot(page, id)).stats?.isFullyBuffered, { timeout: 20_000 }).toBe(true);
  // Into the third pass: no more requests, and no stall beyond the brief pause some browsers make at the wrap.
  const settled = segments.length;
  await page.waitForTimeout(15_000);
  expect(segments).toHaveLength(settled);
  expect((await snapshot(page, id)).state).toBe('playing');
  expect(await longestStall()).toBeLessThan(500);
  // The server sent each of them once: the refill came from the browser's cache, as it would from Mux's.
  expect(await deliveries(page, key)).toEqual({
    '/test/fixtures/loop10-cmaf/v0/seg0.m4s': 1,
    '/test/fixtures/loop10-cmaf/v1/seg1.m4s': 1,
    '/test/fixtures/loop10-cmaf/v1/seg0.m4s': 1,
  });
});

test('when the connection slows after the first segment, steps down without stalling, and stops loading once the loop is in', async ({ page }) => {
  test.slow();
  await throttle(page, /\/v\d+\/seg[1-9]\.ts/, 600);
  await openPage(page, { bandwidth: 50_000_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: cacheable(FIXTURES.loop30), priority: true }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  const longestStall = await trackLongestStall(page, id);
  await expect.poll(async () => (await snapshot(page, id)).stats?.isFullyBuffered, { timeout: 60_000 }).toBe(true);
  const requested = distinct(segments);
  // The fast first segment at the top; the rest lower. No repair: the latest downloads don't sustain the top.
  expect(requested[0]).toBe('v2/0');
  expect(requested.filter((name) => name.endsWith('/0'))).toEqual(['v2/0']);
  expect(new Set(requested.map((name) => name.split('/')[1])).size).toBe(6);
  const settled = segments.length;
  await page.waitForTimeout(10_000);
  expect(segments).toHaveLength(settled);
  // An engine that kept 1080p here stalled for 17 s in the first pass.
  expect(await longestStall()).toBeLessThan(2000);
});

test('a dip in the middle of the loop is repaired once the connection recovers, from the browser cache', async ({ page }) => {
  test.slow();
  await openPage(page, { bandwidth: 50_000_000 });
  const segments = trackSegments(page);
  // The server sends segments 1 and 2 slowly, everything else at full speed. No page.route: it would turn the
  // browser's cache off.
  const key = `dip-${test.info().project.name}-${Date.now()}`;
  const src = `/cached-${key}/slow/600@1,2${FIXTURES.loop30}`;
  const id = await addVideo(page, { src, priority: true }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  const longestStall = await trackLongestStall(page, id);
  await expect.poll(async () => (await snapshot(page, id)).stats?.isFullyBuffered, { timeout: 90_000 }).toBe(true);
  const requested = distinct(segments);
  // Every segment ends at the top rendition.
  for (let index = 0; index < 6; index += 1) expect(requested).toContain(`v2/${index}`);
  const settled = segments.length;
  await page.waitForTimeout(10_000);
  expect(segments).toHaveLength(settled);
  // The server sent each file once: the refills came from the browser's cache, as they would from Mux's.
  const sent = await deliveries(page, key);
  expect(Object.entries(sent).filter(([, count]) => count > 1)).toEqual([]);
  // Nothing under the playhead was dropped: the only pauses are the wrap's.
  expect(await longestStall()).toBeLessThan(500);
});

test('segments from the browser cache leave the bandwidth estimate alone', async ({ page }) => {
  await openPage(page, { bandwidth: 2_000_000 });
  const first = await addVideo(page, { src: cacheable(FIXTURES.loop10Cmaf), priority: true });
  await waitForState(page, first, 'playing');
  test.skip((await snapshot(page, first)).stats?.engine === 'native', 'the browser downloads in native HLS');
  await expect.poll(async () => (await snapshot(page, first)).stats?.isFullyBuffered).toBe(true);
  // The next page starts from a known estimate, then finds every segment in the browser's cache.
  await page.evaluate(() => sessionStorage.setItem('frugal-background-player:bandwidth', '2000000'));
  await page.goto('/test/pages/blank.html');
  const second = await addVideo(page, { src: cacheable(FIXTURES.loop10Cmaf), priority: true });
  await waitForState(page, second, 'playing');
  await expect.poll(async () => (await snapshot(page, second)).stats?.isFullyBuffered).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem('frugal-background-player:bandwidth'))).toBe('2000000');
});
