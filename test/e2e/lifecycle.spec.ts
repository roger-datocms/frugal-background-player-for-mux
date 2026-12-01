import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, scrollTo, snapshot, trackErrors, trackRequests, trackSegments, VIEWPORT_HEIGHT, waitForPreload, waitForState, waitForTime } from './helpers';

test.beforeEach(async ({ page }) => {
  await openPage(page);
});

test('stays unloaded far from the viewport, preloads one segment when near, plays when visible', async ({ page }) => {
  const errors = trackErrors(page);
  const requests = trackRequests(page);
  const segments = trackSegments(page);
  // 5 viewports down: outside the default 2-viewport mount margin.
  const top = VIEWPORT_HEIGHT * 5;
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { top });

  await page.waitForTimeout(1500);
  expect(await snapshot(page, id)).toMatchObject({ state: 'idle', hasVideo: false });
  expect(requests.filter((url) => url.includes('/fixtures/'))).toEqual([]);

  // 1.5 viewports away: inside the mount margin, still invisible.
  await scrollTo(page, top - VIEWPORT_HEIGHT * 2.5);
  await waitForPreload(page, id);
  await page.waitForTimeout(2500);
  const preloaded = await snapshot(page, id);
  expect(preloaded.paused).toBe(true);
  expect(preloaded.currentTime).toBe(0);
  if (preloaded.stats && preloaded.stats.engine !== 'native') {
    expect(segments.map((segment) => segment.index)).toEqual([0]);
    expect(preloaded.stats.bufferedAhead).toBeGreaterThan(4);
    expect(preloaded.stats.bufferedAhead).toBeLessThan(6);
  }

  // Fully visible.
  await scrollTo(page, top - 100);
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 1);
  expect(errors).toEqual([]);
});

test('buffers only a few seconds ahead while playing, and stops downloading once paused off-screen', async ({ page }) => {
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, buffer: 5 }, { top: 100 });
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 6);
  const playing = await snapshot(page, id);
  test.skip(playing.stats?.engine === 'native', 'the browser controls buffering in native HLS');
  // 5 s target, rounded up to whole 5 s segments: never more than 10 s ahead.
  expect(playing.stats!.bufferedAhead).toBeLessThanOrEqual(10.5);
  expect(segments.length).toBeLessThanOrEqual(4);

  // Out of view: paused, player kept.
  await scrollTo(page, VIEWPORT_HEIGHT * 2);
  await waitForState(page, id, 'paused');
  await page.waitForTimeout(1000);
  const countAfterPause = segments.length;
  await page.waitForTimeout(4000);
  expect(segments.length).toBe(countAfterPause);
  expect((await snapshot(page, id)).hasVideo).toBe(true);
});

test('keeps the player however far away, and plays on without downloading anything twice', async ({ page }) => {
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { top: 100 });
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 3);

  await scrollTo(page, VIEWPORT_HEIGHT * 20);
  await waitForState(page, id, 'paused');
  await page.waitForTimeout(3000);
  const away = await snapshot(page, id);
  expect(away).toMatchObject({ state: 'paused', hasVideo: true });
  const countWhileAway = segments.length;

  await scrollTo(page, 0);
  await waitForState(page, id, 'playing');
  // It resumes where it stopped, from what it already holds.
  expect((await snapshot(page, id)).currentTime).toBeGreaterThanOrEqual(away.currentTime);
  test.skip(away.stats?.engine === 'native', 'the browser controls downloads in native HLS');
  await page.waitForTimeout(1000);
  expect(segments.length).toBe(countWhileAway);
  await waitForTime(page, id, away.currentTime + 6);
  const fetched = segments.map((segment) => `${segment.rendition}/${segment.index}`);
  expect(new Set(fetched).size).toBe(fetched.length);
});

test('with unload-margin, destroys the player far from the viewport and rebuilds it on the way back', async ({ page }) => {
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, 'unload-margin': '300%' }, { top: 100 });
  await waitForState(page, id, 'playing');

  // 6 viewports away: outside the 3-viewport unload margin.
  await scrollTo(page, VIEWPORT_HEIGHT * 7);
  await waitForState(page, id, 'idle');
  expect((await snapshot(page, id)).hasVideo).toBe(false);
  expect(await page.evaluate((id) => document.getElementById(id)!.shadowRoot!.querySelectorAll('video').length, id)).toBe(0);
  const countAfterUnload = segments.length;
  await page.waitForTimeout(3000);
  expect(segments.length).toBe(countAfterUnload);

  await scrollTo(page, 0);
  await waitForState(page, id, 'playing');
});

test('priority mounts at once, without waiting for the viewport observers', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true }, { top: 0 });
  // Synchronously after insertion, before any observer callback can have run.
  expect(await page.evaluate(() => {
    const element = document.createElement('frugal-background-player') as HTMLElement & { video: HTMLVideoElement | null };
    element.setAttribute('src', '/test/fixtures/loop30/master.m3u8');
    element.setAttribute('priority', '');
    document.body.append(element);
    const hasVideoNow = element.video !== null;
    element.remove();
    return hasVideoNow;
  })).toBe(true);
  await waitForState(page, id, 'playing');
});

test('priority loads nothing under display: none, and plays once shown', async ({ page }) => {
  const segments = trackSegments(page);
  // The usual pair of a desktop and a mobile hero: CSS hides one, and it must not cost a segment.
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true, hidden: true });
  await page.waitForTimeout(1500);
  expect((await snapshot(page, id)).hasVideo).toBe(false);
  expect(segments).toHaveLength(0);
  await page.evaluate((id) => document.getElementById(id)!.removeAttribute('hidden'), id);
  await waitForState(page, id, 'playing');
});

test('preload="none" loads no media until the element is visible', async ({ page }) => {
  const segments = trackSegments(page);
  const top = VIEWPORT_HEIGHT * 2;
  const id = await addVideo(page, { src: FIXTURES.loop30, preload: 'none' }, { top });
  await waitForState(page, id, 'paused');
  await page.waitForTimeout(2500);
  expect(segments).toEqual([]);
  expect((await snapshot(page, id)).hasVideo).toBe(true);
  await scrollTo(page, top - 100);
  await waitForState(page, id, 'playing');
});
