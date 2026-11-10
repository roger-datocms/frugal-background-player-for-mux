import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, snapshot, waitForState } from './helpers';

test.beforeEach(async ({ page }) => {
  await openPage(page);
});

/** The rendition height the element should allow for a box, given the page's device pixel ratio (capped at 2). */
const expectedCap = (boxWidth: number, dpr: number, ladder: [width: number, height: number][]): number => {
  const needed = boxWidth * Math.min(dpr, 2) * 0.85;
  return (ladder.find(([width]) => width >= needed) ?? ladder[ladder.length - 1]!)[1];
};

const LOOP30_LADDER: [number, number][] = [[480, 270], [960, 540], [1920, 1080]];

for (const boxWidth of [240, 520, 1000]) {
  test(`allows only the rendition a ${boxWidth} px wide box needs`, async ({ page }) => {
    const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: `width: ${boxWidth}px; aspect-ratio: 16 / 9;` });
    await waitForState(page, id, 'playing');
    const { stats } = await snapshot(page, id);
    test.skip(stats?.engine !== 'hls.js', 'rendition choice belongs to the browser in native HLS');
    const dpr = await page.evaluate(() => devicePixelRatio);
    expect(stats!.capHeight).toBe(expectedCap(boxWidth, dpr, LOOP30_LADDER));
    expect(stats!.height).toBeLessThanOrEqual(stats!.capHeight!);
  });
}

test('max-resolution limits the rendition, and "none" lifts the default limit', async ({ page }) => {
  const style = 'width: 1200px; height: 675px;';
  const limited = await addVideo(page, { src: FIXTURES.loop30, 'max-resolution': '540p' }, { style });
  await waitForState(page, limited, 'playing');
  const limitedStats = (await snapshot(page, limited)).stats;
  test.skip(limitedStats?.engine !== 'hls.js', 'rendition choice belongs to the browser in native HLS');
  expect(limitedStats!.capHeight).toBe(540);

  const unlimited = await addVideo(page, { src: FIXTURES.loop30, 'max-resolution': 'none' }, { style, top: 700 });
  await expect.poll(async () => (await snapshot(page, unlimited)).stats?.capHeight).toBe(1080);
});

test('raises the allowed rendition when the element grows', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30 }, { style: 'width: 200px; height: 112px;' });
  await waitForState(page, id, 'playing');
  const before = (await snapshot(page, id)).stats;
  test.skip(before?.engine !== 'hls.js', 'rendition choice belongs to the browser in native HLS');
  expect(before!.capHeight).toBe(270);
  await page.evaluate((id) => {
    document.getElementById(id)!.style.width = '1200px';
    document.getElementById(id)!.style.height = '675px';
  }, id);
  await expect.poll(async () => (await snapshot(page, id)).stats?.capHeight).toBe(1080);
});

test('sizes a portrait video by the side that must cover the box', async ({ page }) => {
  // A 9:16 video covering a 600×340 box must be 600 px wide, so the 360 px rendition is too small at any DPR.
  const wide = await addVideo(page, { src: FIXTURES.portrait10 }, { style: 'width: 600px; height: 340px;' });
  await waitForState(page, wide, 'playing');
  const wideStats = (await snapshot(page, wide)).stats;
  test.skip(wideStats?.engine !== 'hls.js', 'rendition choice belongs to the browser in native HLS');
  expect(wideStats!.capHeight).toBe(1280);
  // The same video in a 150×267 box needs 150 px (300 px at 2×): the small rendition is enough.
  const small = await addVideo(page, { src: FIXTURES.portrait10 }, { style: 'width: 150px; height: 267px;', top: 400 });
  await expect.poll(async () => (await snapshot(page, small)).stats?.capHeight).toBe(640);
});

test('reserves its height from the aspect-ratio attribute before anything loads', async ({ page }) => {
  // Far below the fold, so nothing has loaded.
  const id = await addVideo(page, { src: FIXTURES.loop30, 'aspect-ratio': '16/9' }, { top: 6000, style: 'width: 400px;' });
  expect(await page.evaluate((id) => document.getElementById(id)!.getBoundingClientRect().height, id)).toBeCloseTo(225, 0);
  expect((await snapshot(page, id)).hasVideo).toBe(false);
});

test('keeps the height the page gives it, whatever the aspect ratio says', async ({ page }) => {
  const fixed = await addVideo(page, { src: FIXTURES.loop30, 'aspect-ratio': '16/9' }, { style: 'width: 400px; height: 100px;' });
  const cssRatio = await addVideo(page, { src: FIXTURES.loop30, 'aspect-ratio': '16/9' }, { top: 200, style: 'width: 400px; aspect-ratio: 4 / 1;' });
  await waitForState(page, fixed, 'playing');
  await waitForState(page, cssRatio, 'playing');
  const heights = await page.evaluate(
    (ids) => ids.map((id) => document.getElementById(id)!.getBoundingClientRect().height),
    [fixed, cssRatio],
  );
  expect(heights).toEqual([100, 100]);
});

test('takes its height from the video when the page gives none', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true }, { style: 'width: 400px;' });
  await waitForState(page, id, 'playing');
  await expect.poll(() => page.evaluate((id) => Math.round(document.getElementById(id)!.getBoundingClientRect().height), id)).toBe(225);
});

test('shows a custom poster, hides it with poster="none", and renders slotted placeholders', async ({ page }) => {
  const withPoster = await addVideo(page, { src: FIXTURES.loop30, poster: FIXTURES.poster }, { top: 6000 });
  const withoutPoster = await addVideo(page, { src: FIXTURES.loop30, poster: 'none' }, { top: 6500 });
  const details = await page.evaluate(
    ([withPoster, withoutPoster]) => {
      const img = (id: string) => document.getElementById(id)!.shadowRoot!.querySelector('img')!;
      const placeholder = document.createElement('img');
      placeholder.alt = '';
      document.getElementById(withPoster!)!.append(placeholder);
      const slot = document.getElementById(withPoster!)!.shadowRoot!.querySelector('slot')!;
      return {
        src: img(withPoster!).getAttribute('src'),
        loading: img(withPoster!).loading,
        part: img(withPoster!).getAttribute('part'),
        alt: img(withPoster!).alt,
        isHiddenWithNone: img(withoutPoster!).hidden,
        slotted: slot.assignedElements().length,
        placeholderPosition: getComputedStyle(placeholder).position,
      };
    },
    [withPoster, withoutPoster],
  );
  expect(details).toEqual({
    src: FIXTURES.poster,
    loading: 'lazy',
    part: 'poster',
    alt: '',
    isHiddenWithNone: true,
    slotted: 1,
    placeholderPosition: 'absolute',
  });
});

test('fades the video in over the poster, and keeps it decorative', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30, poster: FIXTURES.poster, priority: true });
  await waitForState(page, id, 'playing');
  const video = await page.evaluate((id) => {
    const video = document.getElementById(id)!.shadowRoot!.querySelector('video')!;
    const poster = document.getElementById(id)!.shadowRoot!.querySelector('img')!;
    return {
      isShown: video.hasAttribute('data-shown'),
      muted: video.muted,
      hasMutedAttribute: video.hasAttribute('muted'),
      playsInline: video.hasAttribute('playsinline'),
      controls: video.controls,
      ariaHidden: video.getAttribute('aria-hidden'),
      tabIndex: video.tabIndex,
      loop: video.loop,
      posterLoading: poster.loading,
      posterPriority: poster.getAttribute('fetchpriority'),
      objectFit: getComputedStyle(video).objectFit,
    };
  }, id);
  expect(video).toEqual({
    isShown: true,
    muted: true,
    hasMutedAttribute: true,
    playsInline: true,
    controls: false,
    ariaHidden: 'true',
    tabIndex: -1,
    loop: true,
    posterLoading: 'eager',
    posterPriority: 'high',
    objectFit: 'cover',
  });
});
