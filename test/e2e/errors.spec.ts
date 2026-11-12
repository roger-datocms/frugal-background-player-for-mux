import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, snapshot, waitForState } from './helpers';

test('reports a missing stream, and recovers when given a working one', async ({ page }) => {
  await openPage(page);
  const id = await addVideo(page, { src: '/missing/master.m3u8', poster: FIXTURES.poster });
  await waitForState(page, id, 'error', 60_000);
  const failed = await snapshot(page, id);
  expect(failed.hasVideo).toBe(false);
  expect(failed.events.some((event) => event.startsWith('error: '))).toBe(true);
  // The poster stays up.
  expect(await page.evaluate((id) => document.getElementById(id)!.shadowRoot!.querySelector('img')!.hidden, id)).toBe(false);

  await page.evaluate(([id, src]) => document.getElementById(id!)!.setAttribute('src', src!), [id, FIXTURES.loop30]);
  await waitForState(page, id, 'playing');
});

test('tries again by itself after a failure', async ({ page }) => {
  await openPage(page);
  let playlistRequests = 0;
  await page.route('**/loop30/master.m3u8', (route) => {
    playlistRequests += 1;
    // hls.js retries a 5xx itself; a 404 is final for it, so the element's own retry is what recovers.
    return playlistRequests === 1 ? route.fulfill({ status: 404, body: 'not yet' }) : route.continue();
  });
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'error', 60_000);
  // No attribute change, no scrolling: the element retries on its own.
  await waitForState(page, id, 'playing', 30_000);
  expect((await snapshot(page, id)).events.filter((event) => event.startsWith('error: '))).toHaveLength(1);
});

test('without Media Source Extensions, every engine gives way to native HLS where the browser has it, before playing', async ({ page }) => {
  await page.addInitScript(() => {
    // What an iPhone before iOS 17.1 looks like to hls.js and the micro engine.
    Reflect.deleteProperty(window, 'MediaSource');
    Reflect.deleteProperty(window, 'ManagedMediaSource');
    Reflect.deleteProperty(window, 'WebKitMediaSource');
  });
  await openPage(page);
  const canPlayNatively = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '');
  const ids = [await addVideo(page, { src: FIXTURES.loop30 }), await addVideo(page, { src: FIXTURES.loop30, engine: 'micro' })];
  for (const id of ids) {
    if (!canPlayNatively) {
      await waitForState(page, id, 'error');
      expect((await snapshot(page, id)).events.join()).toContain('no Media Source Extensions');
      continue;
    }
    // Some builds claim native HLS but can't decode it; both outcomes are legitimate, a hang is not.
    await expect.poll(async () => (await snapshot(page, id)).state, { timeout: 30_000 }).toMatch(/^(playing|error)$/);
    const outcome = await snapshot(page, id);
    if (outcome.state === 'playing') expect(outcome.stats?.engine).toBe('native');
  }
});
