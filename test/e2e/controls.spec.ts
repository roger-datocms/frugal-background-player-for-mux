import { expect, test, type Page } from '@playwright/test';
import { addVideo, FIXTURES, openPage, scrollTo, snapshot, trackErrors, trackRequests, trackSegments, VIEWPORT_HEIGHT, waitForPreload, waitForState, waitForTime } from './helpers';

test.beforeEach(async ({ page }) => {
  await openPage(page);
});

test('the paused attribute and play()/pause() hold and resume playback', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30, paused: true });
  await waitForPreload(page, id);
  await page.waitForTimeout(1500);
  expect((await snapshot(page, id)).currentTime).toBe(0);

  await page.evaluate((id) => (document.getElementById(id) as HTMLElement & { play(): void }).play(), id);
  await waitForState(page, id, 'playing');
  await waitForTime(page, id, 1);
  expect(await page.evaluate((id) => document.getElementById(id)!.hasAttribute('paused'), id)).toBe(false);

  await page.evaluate((id) => (document.getElementById(id) as HTMLElement & { pause(): void }).pause(), id);
  await waitForState(page, id, 'paused');
  const frozenAt = (await snapshot(page, id)).currentTime;
  await page.waitForTimeout(1500);
  const frozen = await snapshot(page, id);
  expect(frozen.currentTime).toBe(frozenAt);
  // The native engine shows no first frame before playing, so it goes from loading to playing.
  expect(frozen.events).toEqual(frozen.stats?.engine === 'native' ? ['loading', 'playing', 'paused'] : ['loading', 'paused', 'loading', 'playing', 'paused']);
});

test('treats paused="false" as not paused, as frameworks write it', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30, paused: 'false', 'no-loop': 'false', priority: 'false' });
  await waitForState(page, id, 'playing');
  expect(await page.evaluate((id) => document.getElementById(id)!.shadowRoot!.querySelector('video')!.loop, id)).toBe(true);
});

test('with respect-reduced-motion, shows only the poster when the visitor prefers reduced motion, and reacts when that changes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const requests = trackRequests(page);
  const still = await addVideo(page, { src: FIXTURES.loop30, poster: FIXTURES.poster, priority: true, 'respect-reduced-motion': true });
  const moving = await addVideo(page, { src: FIXTURES.loop10Cmaf }, { top: 380 });
  await waitForState(page, still, 'static');
  await waitForState(page, moving, 'playing');
  await page.waitForTimeout(1500);
  expect((await snapshot(page, still)).hasVideo).toBe(false);
  expect(requests.filter((url) => url.includes('/loop30/'))).toEqual([]);
  expect(requests.some((url) => url.endsWith(FIXTURES.poster))).toBe(true);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await waitForState(page, still, 'playing');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await waitForState(page, still, 'static');
  expect((await snapshot(page, still)).hasVideo).toBe(false);
});

test('pauses while the page is hidden', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'playing');
  const setVisibility = (state: string) =>
    page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await setVisibility('hidden');
  await waitForState(page, id, 'paused');
  await setVisibility('visible');
  await waitForState(page, id, 'playing');
});

test('reports blocked autoplay, and starts on the next tap', async ({ page }) => {
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    let isAllowed = false;
    document.addEventListener('pointerdown', () => { isAllowed = true; }, true);
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      return isAllowed ? play.call(this) : Promise.reject(new DOMException('blocked by test', 'NotAllowedError'));
    };
  });
  const errors = trackErrors(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, poster: FIXTURES.poster });
  await waitForState(page, id, 'blocked');
  // Pausing while blocked is a plain pause, not a block.
  await page.evaluate((id) => document.getElementById(id)!.setAttribute('paused', ''), id);
  await waitForPreload(page, id);
  await page.evaluate((id) => document.getElementById(id)!.removeAttribute('paused'), id);
  await waitForState(page, id, 'blocked');
  const playButton = page.locator(`#${id}`).getByRole('button', { name: 'Play video' });
  await expect(playButton).toBeVisible();
  await page.mouse.click(1000, 600);
  await waitForState(page, id, 'playing');
  await expect(playButton).toBeHidden();
  expect(errors).toEqual([]);
});

test('shows a play button while autoplay is blocked, and starts on it', async ({ page }) => {
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    let isAllowed = false;
    document.addEventListener('pointerdown', () => { isAllowed = true; }, true);
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      return isAllowed ? play.call(this) : Promise.reject(new DOMException('blocked by test', 'NotAllowedError'));
    };
  });
  const id = await addVideo(page, { src: FIXTURES.loop30, poster: FIXTURES.poster });
  const playButton = page.locator(`#${id}`).getByRole('button', { name: 'Play video' });
  await waitForState(page, id, 'blocked');
  await playButton.click();
  await waitForState(page, id, 'playing');
  await expect(playButton).toBeHidden();
});

test('switches source when src changes, and unloads when it is removed', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'playing');
  expect((await snapshot(page, id)).duration).toBeCloseTo(30, 0);

  await page.evaluate(([id, src]) => document.getElementById(id!)!.setAttribute('src', src!), [id, FIXTURES.loop10Cmaf]);
  await expect.poll(async () => Math.round((await snapshot(page, id)).duration)).toBe(10);
  await waitForState(page, id, 'playing');

  await page.evaluate((id) => document.getElementById(id)!.removeAttribute('src'), id);
  await waitForState(page, id, 'idle');
  expect((await snapshot(page, id)).hasVideo).toBe(false);
});

test('applies several attribute changes made together as one reload', async ({ page }) => {
  const requests = trackRequests(page);
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'playing');
  const playlistsBefore = requests.filter((url) => url.endsWith('master.m3u8')).length;
  await page.evaluate(([id, src]) => {
    const element = document.getElementById(id!)!;
    element.setAttribute('src', src!);
    element.setAttribute('buffer', '4');
    element.setAttribute('max-resolution', '360p');
    element.setAttribute('play-threshold', '0.2');
  }, [id, FIXTURES.loop10Cmaf]);
  await expect.poll(async () => Math.round((await snapshot(page, id)).duration)).toBe(10);
  await waitForState(page, id, 'playing');
  expect(requests.filter((url) => url.endsWith('master.m3u8')).length).toBe(playlistsBefore + 1);
});

test('cleans up when removed from the page, and starts again when re-inserted', async ({ page }) => {
  const errors = trackErrors(page);
  const segments = trackSegments(page);
  const id = await addVideo(page, { src: FIXTURES.loop30, buffer: 20 });
  await waitForState(page, id, 'playing');
  await page.evaluate((id) => {
    const element = document.getElementById(id)!;
    Object.assign(window, { detached: element });
    element.remove();
  }, id);
  await page.waitForTimeout(500);
  const countAfterRemoval = segments.length;
  await page.waitForTimeout(3000);
  expect(segments.length).toBe(countAfterRemoval);
  expect(await page.evaluate(() => {
    const element = (window as unknown as { detached: HTMLElement & { state: string; video: unknown } }).detached;
    return { state: element.state, video: element.video, videos: element.shadowRoot!.querySelectorAll('video').length };
  })).toEqual({ state: 'idle', video: null, videos: 0 });

  await page.evaluate(() => document.body.append((window as unknown as { detached: HTMLElement }).detached));
  await waitForState(page, id, 'playing');
  expect(errors).toEqual([]);
});

test('keeps its player and its buffer when moved in the DOM', async ({ page }) => {
  const errors = trackErrors(page);
  const requests = trackRequests(page);
  const id = await addVideo(page, { src: FIXTURES.loop10Cmaf });
  await waitForState(page, id, 'playing');
  await expect
    .poll(async () => {
      const { stats, currentTime } = await snapshot(page, id);
      // The native engine never reports a complete loop: the browser decides what it buffers.
      return stats?.engine === 'native' ? currentTime > 2 : stats?.isFullyBuffered;
    })
    .toBeTruthy();
  const requestsBefore = requests.length;
  const isSameVideo = await page.evaluate((id) => {
    const element = document.getElementById(id) as HTMLElement & { video: HTMLVideoElement };
    const before = element.video;
    const wrapper = document.createElement('div');
    document.body.append(wrapper);
    // What a framework does when it reorders a list: remove and insert in one task.
    wrapper.append(element);
    return new Promise<boolean>((resolve) => setTimeout(() => resolve(element.video === before), 500));
  }, id);
  expect(isSameVideo).toBe(true);
  await waitForState(page, id, 'playing');
  const movedAt = (await snapshot(page, id)).currentTime;
  await expect.poll(async () => (await snapshot(page, id)).currentTime !== movedAt).toBe(true);
  expect(requests.filter((url) => url.includes('/fixtures/')).length).toBe(requests.slice(0, requestsBefore).filter((url) => url.includes('/fixtures/')).length);
  expect(errors).toEqual([]);
});

test('starts a fresh player when the page comes back from the back/forward cache', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'playing');
  const isReplaced = await page.evaluate((id) => {
    const element = document.getElementById(id) as HTMLElement & { video: HTMLVideoElement | null };
    const before = element.video;
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    return element.video !== before;
  }, id);
  expect(isReplaced).toBe(true);
  await waitForState(page, id, 'playing');
});

test('plays a hero taller than the viewport, which can never be half visible', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30, priority: true }, { style: `width: 100%; height: ${VIEWPORT_HEIGHT * 3}px;` });
  await waitForState(page, id, 'playing');
  // Scrolled so only its last 20% of a viewport shows: below the threshold either way.
  await scrollTo(page, VIEWPORT_HEIGHT * 2.8);
  await waitForState(page, id, 'paused');
});

test('does not play while hidden with display: none, and plays once shown', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30, hidden: true });
  await page.waitForTimeout(1500);
  expect((await snapshot(page, id)).state).not.toBe('playing');
  await page.evaluate((id) => document.getElementById(id)!.removeAttribute('hidden'), id);
  await waitForState(page, id, 'playing');
});

/** Adds a player inside a layer `div` with the given inline style, the way a hover stack hides its inactive layers. */
const addLayeredVideo = (page: Page, src: string, layerStyle: string): Promise<string> =>
  page.evaluate(
    ({ src, layerStyle }) => {
      const layer = document.createElement('div');
      layer.setAttribute('style', layerStyle);
      const element = Object.assign(document.createElement('frugal-background-player'), { recordedEvents: [] });
      element.id = `layer-${document.querySelectorAll('frugal-background-player').length + 1}`;
      element.setAttribute('src', src);
      element.setAttribute('style', 'position: absolute; left: 0; top: 0; width: 640px; height: 360px;');
      layer.append(element);
      document.body.append(layer);
      return element.id;
    },
    { src, layerStyle },
  );

const setLayerStyle = (page: Page, id: string, style: string): Promise<void> =>
  page.evaluate(({ id, style }) => document.getElementById(id)!.parentElement!.setAttribute('style', style), { id, style });

test('a stack of hover previews: hidden layers load nothing until shown, and pause, still loaded, once hidden again', async ({ page }) => {
  const requests = trackRequests(page);
  const shown = await addLayeredVideo(page, FIXTURES.loop30, '');
  const underOpacity = await addLayeredVideo(page, FIXTURES.loop10Cmaf, 'opacity: 0; transition: opacity 0.3s');
  const underVisibility = await addLayeredVideo(page, FIXTURES.short3, 'visibility: hidden');
  await waitForState(page, shown, 'playing');
  await page.waitForTimeout(1500);
  expect((await snapshot(page, underOpacity)).hasVideo).toBe(false);
  expect((await snapshot(page, underVisibility)).hasVideo).toBe(false);
  expect(requests.filter((url) => url.includes('loop10-cmaf') || url.includes('short3'))).toEqual([]);

  // The hover moves on: the second layer fades in and starts, the first is hidden and pauses without unloading.
  await setLayerStyle(page, shown, 'opacity: 0');
  await setLayerStyle(page, underOpacity, 'opacity: 1; transition: opacity 0.3s');
  await waitForState(page, underOpacity, 'playing');
  await waitForState(page, shown, 'paused');
  expect((await snapshot(page, shown)).hasVideo).toBe(true);

  await setLayerStyle(page, underVisibility, '');
  await waitForState(page, underVisibility, 'playing');
});

test('a layer shown again right after an unrelated update resumes playing', async ({ page }) => {
  const id = await addLayeredVideo(page, FIXTURES.loop30, '');
  await waitForState(page, id, 'playing');
  // Hidden, then an update for another reason sees it hidden, then shown again before the next check.
  await setLayerStyle(page, id, 'opacity: 0');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(80);
  await setLayerStyle(page, id, '');
  await waitForState(page, id, 'playing');
});

test('a page that shows the element only once it plays still starts it', async ({ page }) => {
  await page.addStyleTag({ content: 'frugal-background-player { opacity: 0 } frugal-background-player:state(playing) { opacity: 1 }' });
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'playing');
});

test('honors a custom play threshold', async ({ page }) => {
  // 30% of the element is visible at the bottom edge of the viewport.
  const top = VIEWPORT_HEIGHT - 108;
  const strict = await addVideo(page, { src: FIXTURES.loop30 }, { top });
  const lenient = await addVideo(page, { src: FIXTURES.loop10Cmaf, 'play-threshold': 0.2 }, { top, style: 'left: 660px; width: 600px; height: 360px;' });
  await waitForState(page, lenient, 'playing');
  await waitForPreload(page, strict);
});

test('exposes CSS custom states where the browser supports them', async ({ page }) => {
  const id = await addVideo(page, { src: FIXTURES.loop30 });
  await waitForState(page, id, 'playing');
  const matches = await page.evaluate((id) => {
    try {
      return document.getElementById(id)!.matches(':state(playing)');
    } catch {
      return null;
    }
  }, id);
  test.skip(matches === null, ':state() is not supported in this browser');
  expect(matches).toBe(true);
});
