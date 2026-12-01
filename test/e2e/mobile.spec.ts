import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, scrollTo, snapshot, trackErrors, waitForPreload, waitForState } from './helpers';

// Runs only in the phone projects (see playwright.config.ts): a Pixel 7 in Chromium and an iPhone 15 in WebKit.
// These are desktop browser engines with a phone's screen, pixel density, touch input and user agent, not phones.

test.beforeEach(async ({ page }) => {
  await openPage(page);
});

test("counts a phone's pixel density only up to 2×", async ({ page }) => {
  // 500 CSS px: 540p covers it at 2×, but both phones' real densities (2.6× and 3×) would ask for 1080p.
  const boxWidth = 500;
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: `width: ${boxWidth}px; aspect-ratio: 16 / 9;` });
  await waitForState(page, id, 'playing');
  const { stats } = await snapshot(page, id);
  test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  const dpr = await page.evaluate(() => devicePixelRatio);
  expect(boxWidth * dpr * 0.85).toBeGreaterThan(960);
  expect(stats!.capHeight).toBe(540);
});

test('a portrait video covers a portrait screen', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.portrait10 }, { style: 'width: 100vw; height: 100vh;' });
  await waitForState(page, id, 'playing');
  const fit = await page.evaluate((id) => {
    const video = (document.getElementById(id) as HTMLElement & { video: HTMLVideoElement }).video;
    const box = video.getBoundingClientRect();
    return { width: box.width, height: box.height, videoWidth: video.videoWidth, videoHeight: video.videoHeight, objectFit: getComputedStyle(video).objectFit };
  }, id);
  expect(fit.objectFit).toBe('cover');
  expect(fit.width).toBe(await page.evaluate(() => innerWidth));
  expect(fit.height).toBe(await page.evaluate(() => innerHeight));
  expect(fit.videoHeight).toBeGreaterThan(fit.videoWidth);
});

test('preloads below the fold, plays when scrolled to, pauses when scrolled away', async ({ page }) => {
  const top = Math.round((await page.evaluate(() => innerHeight)) * 2.5);
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { top, style: 'width: 100vw; aspect-ratio: 16 / 9;' });
  await waitForPreload(page, id);
  expect((await snapshot(page, id)).currentTime).toBeLessThan(0.2);
  await scrollTo(page, top - 100);
  await waitForState(page, id, 'playing');
  await scrollTo(page, 0);
  await waitForState(page, id, 'paused');
});

test('blocked autoplay starts on the next touch', async ({ page }) => {
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    let isAllowed = false;
    document.addEventListener('touchstart', () => { isAllowed = true; }, true);
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      return isAllowed ? play.call(this) : Promise.reject(new DOMException('blocked by test', 'NotAllowedError'));
    };
  });
  const errors = trackErrors(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, poster: FIXTURES.poster }, { style: 'width: 100vw; aspect-ratio: 16 / 9;' });
  await waitForState(page, id, 'blocked');
  await page.touchscreen.tap(200, 500);
  await waitForState(page, id, 'playing');
  expect(errors).toEqual([]);
});

test('rotating the phone keeps the video playing and allows the rendition the wider box needs', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: 'width: 100vw; aspect-ratio: 16 / 9;' });
  await waitForState(page, id, 'playing');
  const portrait = await snapshot(page, id);
  test.skip(portrait.stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
  expect(portrait.stats!.capHeight).toBe(540);

  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: height, height: width });
  await expect.poll(async () => (await snapshot(page, id)).stats?.capHeight).toBe(1080);
  const before = (await snapshot(page, id)).currentTime;
  await expect.poll(async () => (await snapshot(page, id)).currentTime, { timeout: 20_000 }).toBeGreaterThan(before + 1);
  expect((await snapshot(page, id)).state).toBe('playing');
});
