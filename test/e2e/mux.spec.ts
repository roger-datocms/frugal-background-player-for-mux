import { expect, test, type Page } from '@playwright/test';
import { SEPARATE_AUDIO_VIDEO, VIDEOS } from '../videos';
import { addVideo, openPage, shownError, snapshot, trackRequests, waitForState, waitForTime } from './helpers';

// These run against real Mux streams, so they need the network: tagged `@mux` and run with `npm run test:mux`, apart
// from the offline suite. The videos live in the DatoCMS test project (see test/videos.ts).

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
    // By default the playlist keeps every rendition up to 2160p; the element's size picks among them.
    expect(playlist!.searchParams.get('max_resolution')).toBe('2160p');
    await expect.poll(async () => (await posterOf(page, id)).naturalWidth).toBeGreaterThan(0);
    const poster = new URL((await posterOf(page, id)).src);
    expect(poster.origin + poster.pathname).toBe(`https://image.mux.com/${VIDEOS.short}/thumbnail.webp`);
    expect(poster.searchParams.get('time')).toBe('0');
    expect((await snapshot(page, id)).duration).toBeCloseTo(10.7, 0);
  });

  test('downloads a real loop once', async ({ page }) => {
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': VIDEOS.short }, { style: 'width: 640px; aspect-ratio: 16 / 9;' });
    await waitForState(page, id, 'playing', 30_000);
    const { stats } = await snapshot(page, id);
    test.skip(stats?.engine === 'native', 'the browser controls buffering in native HLS');
    await expect.poll(async () => (await snapshot(page, id)).stats?.isFullyBuffered, { timeout: 30_000 }).toBe(true);
    const segmentsAfterBuffering = requests.filter(isSegment).length;
    expect(segmentsAfterBuffering).toBe(3);
    // Past the loop point once: the second pass must come from memory.
    await waitForTime(page, id, 10);
    await expect.poll(async () => (await snapshot(page, id)).currentTime, { timeout: 15_000 }).toBeLessThan(3);
    await page.waitForTimeout(1000);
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
    // Ladder widths: 414, 736, 1104, 1656.
    const small = await addVideo(page, { 'playback-id': VIDEOS.minute }, { style: 'width: 300px; aspect-ratio: 3 / 2;' });
    const large = await addVideo(page, { 'playback-id': VIDEOS.minute }, { top: 250, style: 'width: 900px; aspect-ratio: 3 / 2;' });
    await waitForState(page, small, 'playing', 30_000);
    const stats = (await snapshot(page, small)).stats;
    test.skip(stats?.engine === 'native', 'rendition choice belongs to the browser in native HLS');
    expect(stats!.capHeight).toBe(dpr === 1 ? 270 : 480);
    await expect.poll(async () => (await snapshot(page, large)).stats?.capHeight, { timeout: 30_000 }).toBe(dpr === 1 ? 720 : 1080);
  });

  test('sizes a portrait video, and honors max-resolution on the server', async ({ page }) => {
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': VIDEOS.portrait, 'max-resolution': '360p' }, { style: 'width: 400px; aspect-ratio: 3 / 4;' });
    await waitForState(page, id, 'playing', 30_000);
    expect(playlistRequests(requests)[0]!.searchParams.get('max_resolution')).toBe('360p');
    const playing = await snapshot(page, id);
    // Mux names tiers after the shorter side: 270×362 is the largest rendition within 360p.
    expect(playing.videoWidth).toBeLessThanOrEqual(360);
    if (playing.stats && playing.stats.engine !== 'native') expect(playing.stats.capHeight).toBe(362);
  });

  test('takes 4K only for a box that needs it, and max-resolution keeps it out', async ({ page }) => {
    const requests = trackRequests(page);
    // A 1280 px box needs 1080p at 1×, 1440p at 2×: never 4K, although the playlist offers it.
    const box = await addVideo(page, { 'playback-id': VIDEOS.fourK }, { style: 'width: 1280px; height: 720px;' });
    await waitForState(page, box, 'playing', 30_000);
    expect((await snapshot(page, box)).videoWidth).toBeLessThan(3840);
    // The native engine asks Mux for the size the box needs: Safari's own player ignores the element's size.
    const isNative = (await snapshot(page, box)).stats?.engine === 'native';
    if (!isNative) expect(playlistRequests(requests)[0]!.searchParams.get('max_resolution')).toBe('2160p');
    const before = playlistRequests(requests).length;
    const capped = await addVideo(page, { 'playback-id': VIDEOS.fourK, 'max-resolution': '1080p', preload: 'none' }, { top: 1500 });
    await expect.poll(() => playlistRequests(requests).length).toBeGreaterThan(before);
    // max-resolution caps every playlist it asks for; the native engine may ask for less still, the size its box needs.
    const tiers = playlistRequests(requests).slice(before).map((url) => Number.parseInt(url.searchParams.get('max_resolution')!, 10));
    expect(tiers.every((tier) => tier <= 1080)).toBe(true);
    expect((await snapshot(page, capped)).hasVideo).toBe(true);
  });

  test('falls back to a Mux MP4 file when the stream fails', async ({ page }) => {
    await page.route(`**/${VIDEOS.short}.m3u8*`, (route) => route.fulfill({ status: 404, body: 'gone' }));
    const id = await addVideo(page, { 'playback-id': VIDEOS.short, priority: true, debug: true }, { style: 'width: 640px; aspect-ratio: 16 / 9;' });
    await waitForState(page, id, 'playing', 60_000);
    const { stats, events } = await snapshot(page, id);
    expect(stats?.engine).toBe('mp4');
    // 640×360: the 480p file is the smallest that fills it at 1×, the 1080p one at 2×.
    const { currentSrc, dpr } = await page.evaluate(
      (id) => ({ currentSrc: (document.getElementById(id) as HTMLElement & { video: HTMLVideoElement }).video.currentSrc, dpr: devicePixelRatio }),
      id,
    );
    expect(currentSrc).toBe(`https://stream.mux.com/${VIDEOS.short}/${dpr > 1.4 ? 'high' : 'medium'}.mp4`);
    expect(events.filter((event) => event.startsWith('debug: ')).at(-1)).toMatch(/→ mp4$/);
    expect(events.some((event) => event.startsWith('error: '))).toBe(false);
  });

  test('reports an unknown playback ID as an error', async ({ page }) => {
    const id = await addVideo(page, { 'playback-id': 'thisPlaybackIdDoesNotExist0000000000' });
    await waitForState(page, id, 'error', 60_000);
    expect((await snapshot(page, id)).events.some((event) => event.startsWith('error: '))).toBe(true);
  });

  /** URL paths of the separate audio renditions the master playlist lists. */
  const audioPlaylistPaths = async (page: Page): Promise<string[]> => {
    const master = await (await page.request.get(`https://stream.mux.com/${SEPARATE_AUDIO_VIDEO}.m3u8`)).text();
    return [...master.matchAll(/TYPE=AUDIO[^\n]*URI="([^"]+)"/g)].map((match) => new URL(match[1]!).pathname);
  };

  test('skips a separate audio track by default, and still loops', async ({ page }) => {
    test.setTimeout(90_000);
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': SEPARATE_AUDIO_VIDEO }, { style: 'width: 640px; aspect-ratio: 16 / 9;' });
    await waitForState(page, id, 'playing', 30_000);
    await waitForTime(page, id, 24, 45_000);
    // Past the 25.5 s end, playback wraps to the start instead of stalling on a missing audio buffer.
    await expect.poll(async () => (await snapshot(page, id)).currentTime, { timeout: 15_000 }).toBeLessThan(10);
    expect((await snapshot(page, id)).state).toBe('playing');
    test.fixme((await snapshot(page, id)).stats?.engine === 'native', 'Safari\'s own player downloads the audio track the playlist lists');
    const audioPaths = await audioPlaylistPaths(page);
    expect(audioPaths.length).toBeGreaterThan(0);
    expect(requests.some((url) => audioPaths.includes(new URL(url).pathname))).toBe(false);
  });

  test('downloads the separate audio track with include-audio', async ({ page }) => {
    const requests = trackRequests(page);
    const id = await addVideo(page, { 'playback-id': SEPARATE_AUDIO_VIDEO, 'include-audio': true }, { style: 'width: 640px; aspect-ratio: 16 / 9;' });
    await waitForState(page, id, 'playing', 30_000);
    await waitForTime(page, id, 3);
    const audioPaths = await audioPlaylistPaths(page);
    expect(requests.some((url) => audioPaths.includes(new URL(url).pathname))).toBe(true);
  });
});
