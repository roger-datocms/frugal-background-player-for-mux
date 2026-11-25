import { expect, test, type Page } from '@playwright/test';
import { addVideo, FIXTURES, openPage, snapshot, waitForState, waitForTime } from './helpers';

// What an engine does when a request fails (engines/policy.ts `retryDelay`). It matches Mux Player's handling of
// hls.js errors, and applies to hls.js and the micro engine alike. Native HLS hides the status of a failed request.
test.beforeEach(() => test.skip(process.env.ENGINE === 'native', 'the browser handles the network in native HLS'));

const LONG = '/test/fixtures/long45/master.m3u8';
const errorsOf = async (page: Page, id: string): Promise<string[]> => (await snapshot(page, id)).events.filter((event) => event.startsWith('error: '));

/** Answers the playlist with 412, as Mux does while it prepares a video, until the returned function is called. */
const routeNotReady = async (page: Page): Promise<{ requests: () => number; finish: () => void }> => {
  let isPreparing = true;
  let requests = 0;
  await page.route('**/loop30/master.m3u8', (route) => {
    requests += 1;
    return isPreparing ? route.fulfill({ status: 412, body: 'not ready' }) : route.continue();
  });
  return { requests: () => requests, finish: () => (isPreparing = false) };
};

test('waits for a video that Mux is still preparing (HTTP 412), without showing an error', async ({ page }) => {
  const playlist = await routeNotReady(page);
  await openPage(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  await page.waitForTimeout(2500);
  expect((await snapshot(page, id)).state).not.toBe('error');
  expect(playlist.requests()).toBe(1);
  playlist.finish();
  // The first retry comes after 5 seconds, on the same engine.
  await waitForState(page, id, 'playing', 15_000);
  expect(playlist.requests()).toBe(2);
  expect(await errorsOf(page, id)).toEqual([]);
  expect((await snapshot(page, id)).stats?.engine).toBe(process.env.ENGINE || 'hls.js');
});

test('retries at once when the browser reports the connection is back', async ({ page }) => {
  const playlist = await routeNotReady(page);
  await openPage(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  await expect.poll(playlist.requests).toBe(1);
  await page.waitForTimeout(500);
  playlist.finish();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  // Well before the 5-second timer.
  await waitForState(page, id, 'playing', 3000);
  expect(await errorsOf(page, id)).toEqual([]);
});

test('does not retry a segment the server refuses (HTTP 403)', async ({ page }) => {
  let refusedAt = 0;
  await page.route('**/long45/**/seg1.ts', (route) => {
    refusedAt ||= Date.now();
    return route.fulfill({ status: 403, body: 'forbidden' });
  });
  await openPage(page);
  const id = await addVideo(page, { src: LONG, priority: true, buffer: '10', debug: true });
  // The engine gives up at once, so the browser's own players (or the error) follow without the retry delays.
  await expect.poll(async () => (await snapshot(page, id)).events.some((event) => event.startsWith('debug: ')), { timeout: 20_000 }).toBe(true);
  expect(Date.now() - refusedAt).toBeLessThan(5000);
});

test('rides out a 12-second outage after playback started, on the same engine', async ({ page }) => {
  test.slow();
  await openPage(page);
  const id = await addVideo(page, { src: LONG, priority: true, buffer: '10' });
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 1);
  const engine = (await snapshot(page, id)).stats?.engine;
  await page.route('**/long45/**/*.ts', (route) => route.abort('internetdisconnected'));
  await page.waitForTimeout(12_000);
  await page.unroute('**/long45/**/*.ts');
  await waitForTime(page, id, 24, 60_000);
  expect(await errorsOf(page, id)).toEqual([]);
  expect((await snapshot(page, id)).stats?.engine).toBe(engine);
});

test('before any media arrived, a dead connection soon gives way to the browser\'s own players', async ({ page }) => {
  await page.route('**/long45/**/*.ts', (route) => route.abort('internetdisconnected'));
  await openPage(page);
  const started = Date.now();
  const id = await addVideo(page, { src: LONG, priority: true, debug: true });
  // Two retries (2 s, then 6 s), not the minute an outage gets.
  await expect.poll(async () => (await snapshot(page, id)).events.some((event) => event.startsWith('debug: ')), { timeout: 30_000 }).toBe(true);
  expect(Date.now() - started).toBeLessThan(20_000);
});

test('a request that never answers is retried, not waited for forever', async ({ page }) => {
  test.slow();
  let isFirst = true;
  await page.route('**/long45/**/seg2.ts', (route) => {
    if (!isFirst) return route.continue();
    isFirst = false;
    // Never answered: the engine's own 10-second limit has to end it.
  });
  await openPage(page);
  const id = await addVideo(page, { src: LONG, priority: true, buffer: '10' });
  await waitForState(page, id, 'playing');
  const engine = (await snapshot(page, id)).stats?.engine;
  await waitForTime(page, id, 14, 60_000);
  expect(await errorsOf(page, id)).toEqual([]);
  expect((await snapshot(page, id)).stats?.engine).toBe(engine);
});
