import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, scrollTo, snapshot, trackSegments, VIEWPORT_HEIGHT, waitForState, waitForTime } from './helpers';

/** `v0` is the lowest rendition of every fixture. */
const renditionsOf = (segments: { rendition: string }[]): string[] => [...new Set(segments.map((segment) => segment.rendition))];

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

test('with a known slow connection, starts low and never upgrades inside the loop', async ({ page }) => {
  await openPage(page, { bandwidth: 300_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  // The local server is fast, so hls.js would upgrade at once if it were allowed to.
  await waitForTime(page, id, 12);
  expect(renditionsOf(segments)).toEqual(['v0']);
  expect((await snapshot(page, id)).stats).toMatchObject({ height: 270, capHeight: 1080 });
});

test('on a moderate connection, a visible video starts one rendition lower to start quickly', async ({ page }) => {
  await openPage(page, { bandwidth: 2_000_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  // The 1080p rendition (1.1 Mbit/s) plays on 2 Mbit/s, but its first segment would take over half its length.
  await waitForTime(page, id, 8);
  expect(renditionsOf(segments)).toEqual(['v1']);
});

test('on a moderate connection, an off-screen preload takes the rendition the box needs', async ({ page }) => {
  await openPage(page, { bandwidth: 2_000_000 });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { top: VIEWPORT_HEIGHT * 2, style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'paused');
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
  await waitForState(page, id, 'paused');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  expect(stats!.initialEstimate).toBeNull();
  // One blind first segment at the playlist's first rendition, then the same segment at the rendition the box needs.
  await expect.poll(() => segments.map((segment) => `${segment.rendition}/${segment.index}`)).toEqual(['v0/0', 'v2/0']);
  await page.waitForTimeout(1500);
  expect(segments).toHaveLength(2);
  // The restarted rendition starts a few frames after the first one; the paused video must still hold a frame.
  expect(await page.evaluate(() => document.querySelector('background-player')!.shadowRoot!.querySelector('video')!.readyState)).toBeGreaterThanOrEqual(2);

  await scrollTo(page, top - 20);
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 7);
  expect(renditionsOf(segments.slice(1))).toEqual(['v2']);
  expect((await snapshot(page, id)).currentTime).toBeGreaterThan(7);
});

test('with an unknown connection and a video that plays at once, upgrades after the first segment and settles', async ({ page, browserName }) => {
  test.slow();
  await openPage(page, { bandwidth: 'unknown' });
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop10Cmaf, priority: true }, { style: 'width: 1200px; height: 675px;' });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  await expect.poll(() => segments.map((segment) => `${segment.rendition}/${segment.index}`).slice(0, 2)).toEqual(['v0/0', 'v1/1']);

  // Into the third pass.
  await page.waitForTimeout(24_000);
  const requested = segments.map((segment) => `${segment.rendition}/${segment.index}`);
  if (browserName === 'chromium' || stats?.engine === 'micro') {
    // Chromium keeps the mixed loop: repairing the first segment would cost it the whole loop again. The micro
    // engine keeps it in every browser.
    expect(requested).toEqual(['v0/0', 'v1/1']);
  } else {
    // Elsewhere, hls.js 1.7 re-fetches the low-quality first segment once, at the better rendition.
    expect(requested).toEqual(['v0/0', 'v1/1', 'v1/0']);
  }
  const settled = segments.length;
  await page.waitForTimeout(6000);
  expect(segments).toHaveLength(settled);
  expect((await snapshot(page, id)).state).toBe('playing');
});
