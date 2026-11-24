import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, snapshot, trackSegments, waitForState, waitForTime } from './helpers';

test.beforeEach(async ({ page }) => {
  await openPage(page);
});

test('downloads a loop once: no requests after the first pass', async ({ page }) => {
  test.slow();
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, buffer: 5 });
  await waitForState(page, id, 'playing');
  const first = await snapshot(page, id);
  test.skip(first.stats?.engine === 'native', 'the browser controls buffering in native HLS');

  // Let the first pass finish: the playhead wraps around to the start.
  await waitForTime(page, id, 26, 45_000);
  await expect.poll(async () => (await snapshot(page, id)).currentTime, { timeout: 15_000 }).toBeLessThan(5);
  const afterFirstPass = await snapshot(page, id);
  expect(afterFirstPass.stats).toMatchObject({ isFullyBuffered: true, keepsLoop: true });
  // Six segments, each requested exactly once, all in one rendition.
  const countAfterFirstPass = segments.length;
  expect(segments.map((segment) => segment.index)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(new Set(segments.map((segment) => segment.rendition)).size).toBe(1);

  // Well into the second pass.
  await waitForTime(page, id, 12, 30_000);
  expect(segments.length).toBe(countAfterFirstPass);
  expect((await snapshot(page, id)).state).toBe('playing');
});

test('plays fragmented MP4 (CMAF) streams, and stops the loader once a short loop is complete', async ({ page }) => {
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop10Cmaf });
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 2);
  const playing = await snapshot(page, id);
  test.skip(playing.stats?.engine === 'native', 'the browser controls buffering in native HLS');
  await expect.poll(async () => (await snapshot(page, id)).stats?.isFullyBuffered).toBe(true);
  const count = segments.length;
  expect(count).toBe(2);
  // Through the loop point and beyond.
  await waitForTime(page, id, 8, 20_000);
  await expect.poll(async () => (await snapshot(page, id)).currentTime, { timeout: 15_000 }).toBeLessThan(4);
  expect(segments.length).toBe(count);
});

test('does not keep a loop whole when it exceeds the memory budget', async ({ page }) => {
  // 30 s at about 0.26 Mbps is about 1 MB: over a 0.1 MB budget.
  const id = await addVideo(page, { src: FIXTURES.loop30, 'max-loop-memory': 0.1, buffer: 30 }, { style: 'width: 200px; height: 112px;' });
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 3);
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'the browser controls buffering in native HLS');
  await expect.poll(async () => (await snapshot(page, id)).stats?.segments).toBe(6);
  expect((await snapshot(page, id)).stats).toMatchObject({ keepsLoop: false, isFullyBuffered: false });
});

test('loops a video shorter than one segment', async ({ page }) => {
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.short3 });
  await waitForState(page, id, 'playing');
  // Three passes of a 3 s video.
  await page.waitForTimeout(9500);
  const after = await snapshot(page, id);
  expect(after.state).toBe('playing');
  expect(after.duration).toBeCloseTo(3, 0);
  if (after.stats && after.stats.engine !== 'native') expect(segments.length).toBe(1);
});

test('no-loop plays once and stays on the last frame', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.short3, 'no-loop': true });
  await waitForState(page, id, 'ended', 20_000);
  await page.waitForTimeout(2000);
  const ended = await snapshot(page, id);
  expect(ended.state).toBe('ended');
  expect(ended.paused).toBe(true);
  expect(ended.currentTime).toBeGreaterThan(2.5);
  expect(ended.events.filter((event) => event === 'ended')).toHaveLength(1);
});
