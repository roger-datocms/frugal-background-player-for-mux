import { expect, test } from '@playwright/test';
import { addVideo, FIXTURES, openPage, scrollTo, snapshot, VIEWPORT_HEIGHT, waitForPreload, waitForState } from './helpers';

test('off-screen players preload one at a time, nearest first; a visible player skips the queue', async ({ page }) => {
  await openPage(page);
  const finished: { url: string; at: number }[] = [];
  const started: { url: string; at: number }[] = [];
  page.on('request', (request) => /seg0\.(ts|m4s)/.test(request.url()) && started.push({ url: request.url(), at: Date.now() }));
  page.on('requestfinished', (request) => /seg0\.(ts|m4s)/.test(request.url()) && finished.push({ url: request.url(), at: Date.now() }));

  // All three are off-screen but within the mount margin; the server sends each first segment in about 2 s.
  const slow = (path: string) => `/slow/600${path}`;
  const first = await addVideo(page, { src: slow(FIXTURES.loop10Cmaf) }, { top: VIEWPORT_HEIGHT * 2, style: 'width: 200px; height: 112px;' });
  const farther = await addVideo(page, { src: slow(FIXTURES.portrait10) }, { top: VIEWPORT_HEIGHT * 2.4, style: 'width: 150px; height: 267px;' });
  const nearer = await addVideo(page, { src: slow(FIXTURES.loop30) }, { top: VIEWPORT_HEIGHT * 1.5, style: 'width: 200px; height: 112px;' });
  for (const id of [first, nearer, farther]) await waitForPreload(page, id, 40_000);
  const engine = (await snapshot(page, nearer)).stats?.engine;
  test.skip(engine === 'native', 'native HLS preloads nothing');

  // Whichever asked first took the free slot. The other two waited, and went nearest first. Nobody overlapped.
  const distance: Record<string, number> = { 'loop30/': 1.5, 'loop10-cmaf/': 2, 'portrait10/': 2.4 };
  const nameOf = (url: string) => Object.keys(distance).find((name) => url.includes(name))!;
  const order = started.map((request) => nameOf(request.url));
  expect([...order].sort()).toEqual(Object.keys(distance).sort());
  expect(distance[order[1]!]).toBeLessThan(distance[order[2]!]!);
  for (const [index, request] of started.entries()) {
    if (index === 0) continue;
    const previousEnd = finished.find((done) => nameOf(done.url) === order[index - 1])!.at;
    expect(request.at).toBeGreaterThanOrEqual(previousEnd);
  }

  // A third player that is visible right away does not wait for anyone.
  await scrollTo(page, 0);
  const visible = await addVideo(page, { src: FIXTURES.short3 }, { top: 0 });
  await waitForState(page, visible, 'playing');
});
