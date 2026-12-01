import { expect, test, type Page } from '@playwright/test';
import { addVideo, openPage, snapshot, trackSegments, waitForState, waitForTime, type SegmentRequest } from './helpers';

// Failure modes that cost billed seconds or freeze a video. Every engine must pass them: run the file with
// ENGINE=native too.

const LONG = '/test/fixtures/long45/master.m3u8';
const GAPS = '/test/fixtures/gap15/master.m3u8';
const BIG_HOLE = '/test/fixtures/hole3/master.m3u8';

/** How often each segment was requested. */
const countsOf = (segments: readonly SegmentRequest[]): Map<number, number> =>
  segments.reduce((counts, { index }) => counts.set(index, (counts.get(index) ?? 0) + 1), new Map<number, number>());

/** Plays faster, so a 45 s video ends or wraps within the test's time. */
const speedUp = (page: Page, id: string): Promise<void> =>
  page.evaluate((id) => {
    const video = (document.getElementById(id) as HTMLElement & { video: HTMLVideoElement | null }).video!;
    video.playbackRate = 4;
  }, id);

test('a loop too big to keep downloads each segment once per pass, and wraps', async ({ page }) => {
  test.slow();
  await openPage(page);
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: LONG, priority: true, 'max-loop-memory': '0.01', buffer: '10' });
  await waitForState(page, id, 'playing');
  test.skip((await snapshot(page, id)).stats?.engine === 'native', 'the browser controls downloads in native HLS');
  await speedUp(page, id);
  await waitForTime(page, id, 40, 60_000);
  // The wrap: the playhead comes back to the start, and keeps playing there.
  await expect.poll(async () => (await snapshot(page, id)).currentTime, { timeout: 30_000 }).toBeLessThan(15);
  await waitForTime(page, id, 3);
  for (const [index, count] of countsOf(segments)) expect(count, `segment ${index}`).toBeLessThanOrEqual(2);
  expect((await snapshot(page, id)).state).toBe('playing');
});

test('no-loop ends a video longer than the back buffer', async ({ page }) => {
  test.slow();
  await openPage(page);
  const id = await addVideo(page, { src: LONG, priority: true, 'no-loop': true });
  await waitForState(page, id, 'playing');
  await speedUp(page, id);
  await waitForState(page, id, 'ended', 60_000);
});

test('rides out a two-second network outage without an error or a second download', async ({ page }) => {
  await openPage(page);
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: LONG, priority: true, buffer: '10' });
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 1);
  await page.route('**/long45/**/*.ts', (route) => route.abort('internetdisconnected'));
  await page.waitForTimeout(2000);
  await page.unroute('**/long45/**/*.ts');
  await waitForTime(page, id, 12, 40_000);
  const { events, state } = await snapshot(page, id);
  expect(events.filter((event) => event.startsWith('error: '))).toEqual([]);
  expect(state).toBe('playing');
  test.fixme((await snapshot(page, id)).stats?.engine === 'native', 'Safari\'s own player decides its retries, and may download a segment twice');
  // Requests the outage aborted repeat; nothing that arrived is downloaded again.
  const arrived = segments.filter(({ index }) => index <= 2);
  expect([...countsOf(arrived).values()].every((count) => count === 1)).toBe(true);
});

test('retries a segment that fails with a server error, on the same engine', async ({ page }) => {
  await openPage(page);
  let isFailed = false;
  await page.route('**/long45/v0/seg3.ts', (route) => {
    if (isFailed) return route.continue();
    isFailed = true;
    return route.fulfill({ status: 503, body: 'busy' });
  });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: LONG, priority: true, buffer: '10' });
  await waitForState(page, id, 'playing');
  const engine = (await snapshot(page, id)).stats?.engine;
  await waitForTime(page, id, 17, 40_000);
  const now = await snapshot(page, id);
  expect(now.stats?.engine).toBe(engine);
  expect(now.events.filter((event) => event.startsWith('error: '))).toEqual([]);
  if (engine !== 'native') expect(countsOf(segments).get(0)).toBe(1);
});

test('plays across holes between segments', async ({ page }) => {
  await openPage(page);
  const id = await addVideo(page, { src: GAPS, priority: true });
  await waitForState(page, id, 'playing');
  // Past a 0.2 s hole at 5 s and a 0.8 s hole at 10.2 s.
  await waitForTime(page, id, 12, 30_000);
  expect((await snapshot(page, id)).state).toBe('playing');
});

test('plays past a 3 s hole in the media, on its own', async ({ page }) => {
  await openPage(page);
  const id = await addVideo(page, { src: BIG_HOLE, priority: true });
  await waitForState(page, id, 'playing');
  // The first segment ends at 5 s, the second starts at 8 s.
  await waitForTime(page, id, 9, 30_000);
  const now = await snapshot(page, id);
  expect(now.state).toBe('playing');
  expect(now.events.filter((event) => event.startsWith('error: '))).toEqual([]);
});
