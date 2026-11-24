import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, shownError, snapshot, trackErrors, waitForState } from './helpers';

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
  let isMissing = true;
  // hls.js retries a 5xx itself; a 404 is final for it and for native HLS, so the element's own retry recovers.
  await page.route('**/loop30/master.m3u8', (route) => (isMissing ? route.fulfill({ status: 404, body: 'not yet' }) : route.continue()));
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'error', 60_000);
  isMissing = false;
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

test('an engine whose code fails to load counts as a failed engine, not a player stuck loading', async ({ page }) => {
  test.skip(process.env.ENGINE === 'micro', 'the micro engine comes with the page, not on demand');
  await page.route(/\/chunks\/hlsjs-/, (route) => route.abort());
  await openPage(page);
  const errors = trackErrors(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true });
  // The browser's own HLS player takes over where there is one; elsewhere the element reports the error.
  await expect.poll(async () => (await snapshot(page, id)).state, { timeout: 30_000 }).toMatch(/^(playing|error)$/);
  const { state, stats, events } = await snapshot(page, id);
  if (state === 'playing') expect(stats?.engine).toBe('native');
  else expect(events.join()).toContain('could not be loaded');
  expect(errors.filter((error) => /unhandled|dynamically imported/i.test(error))).toEqual([]);
});

test('shows the reason on the element after a total failure, unless hide-error-message is set', async ({ page }) => {
  await openPage(page);
  const shown = await addVideo(page, { src: '/missing/master.m3u8' });
  const hidden = await addVideo(page, { src: '/missing/master.m3u8', 'hide-error-message': true }, { top: 380 });
  await waitForState(page, shown, 'error', 60_000);
  await waitForState(page, hidden, 'error', 60_000);
  expect(await shownError(page, shown)).toMatch(/^Background video error: /);
  expect(await shownError(page, hidden)).toBeNull();
  // The event still tells the page.
  expect((await snapshot(page, hidden)).events.some((event) => event.startsWith('error: '))).toBe(true);
});
