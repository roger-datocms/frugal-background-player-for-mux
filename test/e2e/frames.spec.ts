import { expect, test, type Frame, type Page } from '@playwright/test';
import { addVideo, FIXTURES, openPage, scrollTo, snapshot, waitForState } from './helpers';

const FRAME_HEIGHT = 400;

/**
 * Adds an iframe that shows the blank test page, and waits for the element to be defined inside it.
 *
 * @param origin - Origin of the framed page; empty for the same origin as the outer page
 * @param height - Height of the iframe in pixels
 */
const addFrame = async (page: Page, { origin = '', height = FRAME_HEIGHT } = {}): Promise<Frame> => {
  await page.evaluate(
    ({ source, height }) => {
      const frame = document.createElement('iframe');
      frame.src = source;
      frame.setAttribute('style', `position: absolute; left: 0; top: 0; width: 640px; height: ${height}px; border: 0;`);
      document.body.style.minHeight = `${height + 2000}px`;
      document.body.append(frame);
    },
    { source: `${origin}/test/pages/blank.html`, height },
  );
  const frame = await (await page.waitForSelector('iframe')).contentFrame();
  if (!frame) throw new Error('The iframe has no frame');
  await frame.waitForFunction(() => customElements.get('smarter-background-video') !== undefined);
  return frame;
};

test.beforeEach(async ({ page }) => {
  await openPage(page);
});

for (const kind of ['same-origin', 'cross-origin'] as const) {
  test(`in a ${kind} frame that scrolls its own content, the zones follow the frame's viewport`, async ({ page, baseURL }) => {
    const frame = await addFrame(page, { origin: kind === 'cross-origin' ? baseURL!.replace('localhost', '127.0.0.1') : '' });
    // One frame height below the frame's edge: inside the default 200% mount margin, and invisible.
    const near = await addVideo(frame, { src: FIXTURES.loop30 }, { top: FRAME_HEIGHT * 2 });
    // Five frame heights below the edge: outside it.
    const far = await addVideo(frame, { src: FIXTURES.loop30 }, { top: FRAME_HEIGHT * 6 });

    await waitForState(frame, near, 'paused');
    expect(await snapshot(frame, far)).toMatchObject({ state: 'idle', hasVideo: false });

    await scrollTo(frame, FRAME_HEIGHT * 2 - 20);
    await waitForState(frame, near, 'playing');

    // Back at the top, the video is out of sight but inside the unload margin: the player stays.
    await scrollTo(frame, 0);
    await waitForState(frame, near, 'paused');
    await page.waitForTimeout(1500);
    expect(await snapshot(frame, near)).toMatchObject({ state: 'paused', hasVideo: true });
  });
}

test('in a frame as tall as its content, the zones follow the page viewport', async ({ page }) => {
  const frame = await addFrame(page, { height: 6000 });
  const id = await addVideo(frame, { src: FIXTURES.loop30 }, { top: 3600 });
  // addVideo grows the body for scrolling; this frame must not scroll.
  await frame.evaluate(() => {
    document.body.style.minHeight = '';
  });

  await page.waitForTimeout(1500);
  expect(await snapshot(frame, id)).toMatchObject({ state: 'idle', hasVideo: false });

  // 1.5 page viewports away: inside the mount margin, still invisible.
  await scrollTo(page, 3600 - 720 * 2.5);
  await waitForState(frame, id, 'paused');

  await scrollTo(page, 3600 - 100);
  await waitForState(frame, id, 'playing');
});
