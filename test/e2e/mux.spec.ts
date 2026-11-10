import { expect, test, type Page } from '@playwright/test';
import { addVideo, openPage, snapshot, trackRequests, waitForState, waitForTime } from './helpers';

/**
 * These run against real Mux streams: public videos from www.datocms.com. They need the network, so they are tagged
 * `@mux` and run with `npm run test:mux`, apart from the offline suite.
 */
const VIDEOS = {
  /** 10.7 s, 3 segments, 480×270 to 1920×1080. */
  short: 'goGuGfWk00LaymzN28ox44TAz00xOxea8i',
  /** 61.7 s, 414×270 to 1656×1080. */
  minute: '41n005I01cshC02vPeSunBhVOYGomfIUOd02',
  /** 12.2 s portrait, 270×362 to 466×624. */
  portrait: 'uzYE02PAHSMwU91m01CoQtM00xMZuLr1Tm3',
  /** 114.5 s, up to 3840×2160. */
  fourK: 'J4hewLsYwGljp7i5zPXKCtub2xmcsxeW',
} as const;

const isSegment = (url: string): boolean => /\.mux\.com\/v1\/chunk\//.test(url);
const playlistRequests = (requests: string[]): URL[] => requests.filter((url) => url.includes('stream.mux.com/')).map((url) => new URL(url));
const posterOf = (page: Page, id: string) =>
  page.evaluate((id) => {
    const img = document.getElementById(id)!.shadowRoot!.querySelector('img')!;
    return { src: img.currentSrc || img.src, naturalWidth: img.naturalWidth, isComplete: img.complete };
  }, id);

test.describe('@mux', () => {
  test.beforeEach(async ({ page }) => {
    await openPage(page);
  });

  test('plays a playback ID, with the first frame as poster', async ({ page }) => {
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': VIDEOS.short }, { style: 'width: 640px; aspect-ratio: 16 / 9;' });
    await waitForState(page, id, 'playing', 30_000);
    await waitForTime(page, id, 1);
    const [playlist] = playlistRequests(requests);
    expect(playlist!.pathname).toBe(`/${VIDEOS.short}.m3u8`);
    // The default limit keeps renditions above 1080p out of the playlist.
    expect(playlist!.searchParams.get('max_resolution')).toBe('1080p');
    await expect.poll(async () => (await posterOf(page, id)).naturalWidth).toBeGreaterThan(0);
    const poster = new URL((await posterOf(page, id)).src);
    expect(poster.origin + poster.pathname).toBe(`https://image.mux.com/${VIDEOS.short}/thumbnail.webp`);
    expect(poster.searchParams.get('time')).toBe('0');
    expect((await snapshot(page, id)).duration).toBeCloseTo(10.7, 0);
  });

  test('downloads a real loop once', async ({ page }) => {
    test.slow();
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': VIDEOS.short }, { style: 'width: 640px; aspect-ratio: 16 / 9;' });
    await waitForState(page, id, 'playing', 30_000);
    const { stats } = await snapshot(page, id);
    test.skip(stats?.engine !== 'hls.js', 'the browser controls buffering in native HLS');
    await expect.poll(async () => (await snapshot(page, id)).stats?.isFullyBuffered, { timeout: 30_000 }).toBe(true);
    const segmentsAfterBuffering = requests.filter(isSegment).length;
    expect(segmentsAfterBuffering).toBe(3);
    // Two more passes.
    await page.waitForTimeout(24_000);
    expect(requests.filter(isSegment).length).toBe(segmentsAfterBuffering);
    expect((await snapshot(page, id)).state).toBe('playing');
  });

  test('clips a long video to a short loop, and starts the poster at the clip', async ({ page }) => {
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': VIDEOS.minute, 'clip-start': 20, 'clip-end': 30 }, { style: 'width: 640px; aspect-ratio: 3 / 2;' });
    await waitForState(page, id, 'playing', 30_000);
    expect((await snapshot(page, id)).duration).toBeCloseTo(10, 0);
    const [playlist] = playlistRequests(requests);
    expect(playlist!.searchParams.get('asset_start_time')).toBe('20');
    expect(playlist!.searchParams.get('asset_end_time')).toBe('30');
    expect(new URL((await posterOf(page, id)).src).searchParams.get('time')).toBe('20');
  });

  test('picks renditions from the real ladder by the size of the box', async ({ page }) => {
    const dpr = await page.evaluate(() => Math.min(devicePixelRatio, 2));
    // Ladder widths: 414, 552, 828, 1104, 1656.
    const small = await addVideo(page, { 'playback-id': VIDEOS.minute }, { style: 'width: 300px; aspect-ratio: 3 / 2;' });
    const large = await addVideo(page, { 'playback-id': VIDEOS.minute }, { top: 250, style: 'width: 900px; aspect-ratio: 3 / 2;' });
    await waitForState(page, small, 'playing', 30_000);
    const stats = (await snapshot(page, small)).stats;
    test.skip(stats?.engine !== 'hls.js', 'rendition choice belongs to the browser in native HLS');
    expect(stats!.capHeight).toBe(dpr === 1 ? 270 : 360);
    await expect.poll(async () => (await snapshot(page, large)).stats?.capHeight, { timeout: 30_000 }).toBe(dpr === 1 ? 540 : 1080);
  });

  test('sizes a portrait video, and honors max-resolution on the server', async ({ page }) => {
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': VIDEOS.portrait, 'max-resolution': '360p' }, { style: 'width: 400px; aspect-ratio: 3 / 4;' });
    await waitForState(page, id, 'playing', 30_000);
    expect(playlistRequests(requests)[0]!.searchParams.get('max_resolution')).toBe('360p');
    const playing = await snapshot(page, id);
    // Mux names tiers after the shorter side: 360×482 is the largest rendition within 360p.
    expect(playing.videoWidth).toBeLessThanOrEqual(360);
    if (playing.stats?.engine === 'hls.js') expect(playing.stats.capHeight).toBe(482);
  });

  test('keeps 4K renditions out unless asked', async ({ page }) => {
    const requests = trackRequests(page);
    const capped = await addVideo(page, { 'playback-id': VIDEOS.fourK }, { style: 'width: 1280px; height: 720px;' });
    await waitForState(page, capped, 'playing', 30_000);
    expect((await snapshot(page, capped)).videoWidth).toBeLessThanOrEqual(1920);
    const uncapped = await addVideo(page, { 'playback-id': VIDEOS.fourK, 'max-resolution': 'none', preload: 'none' }, { top: 1500 });
    await expect.poll(() => playlistRequests(requests).length).toBe(2);
    expect(playlistRequests(requests)[1]!.searchParams.has('max_resolution')).toBe(false);
    expect((await snapshot(page, uncapped)).hasVideo).toBe(true);
  });

  test('reports an unknown playback ID as an error', async ({ page }) => {
    const id = await addVideo(page, { 'playback-id': 'thisPlaybackIdDoesNotExist0000000000' });
    await waitForState(page, id, 'error', 60_000);
    expect((await snapshot(page, id)).events.some((event) => event.startsWith('error: '))).toBe(true);
  });
});
