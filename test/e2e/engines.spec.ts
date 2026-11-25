import { expect, test, type Page } from '@playwright/test';
import { addVideo, FIXTURES, openPage, shownError, snapshot, waitForState, waitForTime } from './helpers';

test('plays across a discontinuity', async ({ page }) => {
  await page.route('**/discontinuity/index.m3u8', (route) =>
    route.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      body: ['#EXTM3U', '#EXT-X-TARGETDURATION:5', '#EXTINF:5,', '/test/fixtures/loop30/v0/seg0.ts', '#EXT-X-DISCONTINUITY', '#EXTINF:5,', '/test/fixtures/short3/v0/seg0.ts', '#EXT-X-ENDLIST'].join('\n'),
    }),
  );
  await openPage(page);
  const id = await addVideo(page, { src: '/discontinuity/index.m3u8', priority: true });
  await waitForState(page, id, 'playing');
  // Past the switch from one encoding to the other at 5 s.
  await waitForTime(page, id, 6.5, 30_000);
  expect((await snapshot(page, id)).events.filter((event) => event.startsWith('error: '))).toEqual([]);
});

test('a page that imports the micro engine plays with it, without loading hls.js', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(request.url());
  });
  await openPage(page, { engine: 'micro' });
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  await waitForState(page, id, 'playing');
  expect((await snapshot(page, id)).stats?.engine).toBe('micro');
  expect(scripts.some((url) => /\/hls-[A-Z0-9]+\.js$/.test(url))).toBe(false);
});

const BYTE_RANGE = '/byterange/index.m3u8';

/** A VOD playlist with byte ranges: native HLS plays it, the micro engine refuses it. */
const routeByteRangePlaylist = async (page: Page): Promise<void> => {
  await page.route(`**${BYTE_RANGE}`, (route) =>
    route.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      body: ['#EXTM3U', '#EXT-X-VERSION:4', '#EXT-X-TARGETDURATION:5', '#EXT-X-PLAYLIST-TYPE:VOD']
        .concat(['seg0.ts', 'seg1.ts', 'seg2.ts'].flatMap((name) => ['#EXTINF:5,', `#EXT-X-BYTERANGE:${SIZES[name]}@0`, `/test/fixtures/loop30/v0/${name}`]))
        .concat('#EXT-X-ENDLIST')
        .join('\n'),
    }),
  );
};
const SIZES: Record<string, number> = { 'seg0.ts': 136300, 'seg1.ts': 145136, 'seg2.ts': 141564 };

test('an engine that fails hands over only to the browser\'s own players, and debug says so', async ({ page }) => {
  await routeByteRangePlaylist(page);
  await openPage(page, { engine: 'micro' });
  const id = await addVideo(page, { src: BYTE_RANGE, priority: true, debug: true });
  await expect.poll(async () => (await snapshot(page, id)).events.find((event) => event.startsWith('debug: ')), { timeout: 20_000 }).toBeTruthy();
  const canPlayNatively = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '');
  // An HLS URL has no MP4 files, so native HLS is the only fallback, where the browser has it.
  await expect.poll(async () => (await snapshot(page, id)).state, { timeout: 20_000 }).toBe(canPlayNatively ? 'playing' : 'error');
  const { events, stats } = await snapshot(page, id);
  expect(events.filter((event) => event.startsWith('debug: '))).toEqual(
    canPlayNatively ? ['debug: fallback micro → native'] : ['debug: failure micro → null'],
  );
  if (canPlayNatively) expect(stats?.engine).toBe('native');
  // With debug, the reason shows even while a fallback plays.
  expect(await shownError(page, id)).toMatch(/micro: unsupported stream: unsupported tag #EXT-X-BYTERANGE/);
});

test('without debug, a fallback plays silently, and only a total failure shows on the element', async ({ page }) => {
  await routeByteRangePlaylist(page);
  await openPage(page, { engine: 'micro' });
  const id = await addVideo(page, { src: BYTE_RANGE, priority: true });
  const canPlayNatively = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '');
  await expect.poll(async () => (await snapshot(page, id)).state, { timeout: 20_000 }).toBe(canPlayNatively ? 'playing' : 'error');
  const { events } = await snapshot(page, id);
  expect(events.some((event) => event.startsWith('debug: '))).toBe(false);
  if (canPlayNatively) expect(await shownError(page, id)).toBeNull();
  else expect(await shownError(page, id)).toMatch(/^Background video error: micro: unsupported stream: unsupported tag #EXT-X-BYTERANGE/);
});

test('a page that does not import the micro engine plays with hls.js, and never loads the micro engine', async ({ page }) => {
  test.skip(Boolean(process.env.ENGINE), 'checks the default engine');
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(request.url());
  });
  await openPage(page, { engine: 'hls.js' });
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  await waitForState(page, id, 'playing');
  expect((await snapshot(page, id)).stats?.engine).toBe('hls.js');
  expect(scripts.some((url) => /micro/.test(url))).toBe(false);
});

test('a micro import that runs after players exist moves them to the micro engine', async ({ page }) => {
  test.skip(Boolean(process.env.ENGINE), 'checks the default engine');
  // A framework may load the page's micro import after the element's (a layout registers the element, a page imports micro).
  await openPage(page, { engine: 'hls.js' });
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  await waitForState(page, id, 'playing');
  expect((await snapshot(page, id)).stats?.engine).toBe('hls.js');
  await page.addScriptTag({ type: 'module', url: '/dist/standalone/micro-playback-engine.js' });
  await expect.poll(async () => (await snapshot(page, id)).stats?.engine).toBe('micro');
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 1);
});
