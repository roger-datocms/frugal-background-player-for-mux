import { expect, type Frame, type Page, type Request } from '@playwright/test';

/** A page, or a frame inside one. */
export type Scope = Page | Frame;

export const FIXTURES = {
  /** 30 s, 6 segments of 5 s, renditions 480×270, 960×540 and 1920×1080, MPEG-TS. */
  loop30: '/test/fixtures/loop30/master.m3u8',
  /** 10 s, 2 segments, renditions 640×360 and 1280×720, fragmented MP4. */
  loop10Cmaf: '/test/fixtures/loop10-cmaf/master.m3u8',
  /** 3 s, a single segment and rendition. */
  short3: '/test/fixtures/short3/master.m3u8',
  /** 10 s portrait, renditions 360×640 and 720×1280. */
  portrait10: '/test/fixtures/portrait10/master.m3u8',
  poster: '/test/fixtures/poster.jpg',
} as const;

/**
 * A fixture served the way Mux serves segments: cacheable, so the browser's cache may answer a repeat request. With
 * a key, the server counts what it really sends; read the counts with {@link deliveries}.
 */
export const cacheable = (fixture: string, key?: string): string => `/cached${key ? `-${key}` : ''}${fixture}`;

/** Segments the server really sent under a {@link cacheable} key, by path. Requests the browser's cache answered don't count. */
export const deliveries = async (page: Page, key: string): Promise<Record<string, number>> => (await page.request.get(`/deliveries/${key}`)).json();

export const VIEWPORT_HEIGHT = 720;

type Attributes = Record<string, string | number | true>;

/** With `ENGINE=native` (or `hls.js`) in the environment, forces that engine on every element. */
export const useEngineUnderTest = async (page: Page): Promise<void> => {
  const engine = process.env.ENGINE;
  if (engine) await page.addInitScript((engine) => Object.assign(globalThis, { BACKGROUND_PLAYER_TEST: { engine } }), engine);
};

/** A media segment request, as seen by the browser. */
export type SegmentRequest = { url: string; at: number; rendition: string; index: number };

/**
 * Opens the blank test page and waits for the element to be defined.
 *
 * @param bandwidth - What the player knows about the connection before its first segment: a number of bits per
 *   second (as left by an earlier page), or `unknown` for a browser without any estimate. Defaults to a fast one,
 *   so tests don't depend on what the browser reports about this machine.
 */
export const openPage = async (
  page: Page,
  { bandwidth = 50_000_000 }: { bandwidth?: number | 'unknown' } = {},
): Promise<void> => {
  await useEngineUnderTest(page);
  await page.addInitScript((bandwidth) => {
    if (sessionStorage.getItem('frugal-background-player:test-seeded')) return;
    sessionStorage.setItem('frugal-background-player:test-seeded', '1');
    if (bandwidth === 'unknown') {
      sessionStorage.removeItem('frugal-background-player:bandwidth');
      // Chromium reports a downlink; pretend to be a browser that doesn't.
      Object.defineProperty(Navigator.prototype, 'connection', { configurable: true, get: () => undefined });
    } else {
      sessionStorage.setItem('frugal-background-player:bandwidth', String(bandwidth));
    }
  }, bandwidth);
  await page.goto('/test/pages/blank.html');
  await page.waitForFunction(() => customElements.get('frugal-background-player') !== undefined);
};

/**
 * Adds a `<frugal-background-player>` to the page.
 *
 * @param top - Distance from the top of the page in pixels; the page grows to fit
 * @param style - Inline CSS of the element; defaults to a 640×360 box
 * @returns The element's id
 */
export const addVideo = async (page: Scope, attributes: Attributes, { top = 0, style = 'width: 640px; height: 360px;' } = {}): Promise<string> =>
  page.evaluate(
    ({ attributes, top, style }) => {
      const element = document.createElement('frugal-background-player');
      element.id = `video-${document.querySelectorAll('frugal-background-player').length + 1}`;
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value === true ? '' : String(value));
      element.setAttribute('style', `position: absolute; left: 0; top: ${top}px; ${style}`);
      const events: string[] = [];
      element.addEventListener('statechange', (event) => events.push((event as CustomEvent).detail.state));
      element.addEventListener('error', (event) => events.push(`error: ${(event as unknown as CustomEvent).detail.reason}`));
      element.addEventListener('debug', (event) => {
        const { type, engine, nextEngine } = (event as CustomEvent).detail;
        events.push(`debug: ${type} ${engine} → ${nextEngine}`);
      });
      Object.assign(element, { recordedEvents: events });
      document.body.style.minHeight = `${Math.max(document.body.offsetHeight, top + 4000)}px`;
      document.body.append(element);
      return element.id;
    },
    { attributes, top, style },
  );

/** The error the element shows on itself, or null while it shows none. */
export const shownError = (page: Scope, id: string): Promise<string | null> =>
  page.evaluate((id) => {
    const box = document.getElementById(id)!.shadowRoot!.querySelector<HTMLElement>('[part="error"]');
    return box && !box.hidden ? box.textContent : null;
  }, id);

/** Collects media segment requests (not playlists) from now on. */
export const trackSegments = (page: Page): SegmentRequest[] => {
  const requests: SegmentRequest[] = [];
  const started = Date.now();
  page.on('request', (request: Request) => {
    const match = request.url().match(/\/(v\d+)\/seg(\d+)\.(ts|m4s)/);
    if (match) requests.push({ url: request.url(), at: Date.now() - started, rendition: match[1]!, index: Number(match[2]) });
  });
  return requests;
};

/**
 * Measures how long the element's video waits for data while playing, from now on. The pause at a loop's wrap counts
 * too, so compare against a bound, not zero.
 *
 * @returns The longest single wait so far, in milliseconds
 */
export const trackLongestStall = async (page: Page, id: string): Promise<() => Promise<number>> => {
  await page.evaluate((id) => {
    const video = (document.getElementById(id) as HTMLElement & { video: HTMLVideoElement }).video;
    const record = { since: 0, longest: 0 };
    Object.assign(video, { stallRecord: record });
    video.addEventListener('waiting', () => (record.since = performance.now()));
    video.addEventListener('playing', () => {
      if (record.since) record.longest = Math.max(record.longest, performance.now() - record.since);
      record.since = 0;
    });
  }, id);
  return () =>
    page.evaluate((id) => {
      const video = (document.getElementById(id) as HTMLElement & { video: HTMLVideoElement & { stallRecord: { since: number; longest: number } } }).video;
      const { since, longest } = video.stallRecord;
      return Math.max(longest, since ? performance.now() - since : 0);
    }, id);
};

/** Collects every request URL from now on. */
export const trackRequests = (page: Page): string[] => {
  const urls: string[] = [];
  page.on('request', (request: Request) => urls.push(request.url()));
  return urls;
};

type Snapshot = {
  state: string;
  hasVideo: boolean;
  paused: boolean | null;
  currentTime: number;
  duration: number;
  videoWidth: number;
  stats: {
    engine: string;
    bufferedAhead: number;
    segments: number;
    bytes: number;
    height: number | null;
    capHeight: number | null;
    isFullyBuffered: boolean;
    keepsLoop: boolean;
    initialEstimate: number | null;
  } | null;
  events: string[];
};

/** Reads the element's public state in one round trip. */
export const snapshot = async (page: Scope, id: string): Promise<Snapshot> =>
  page.evaluate((id) => {
    const element = document.getElementById(id) as HTMLElement & {
      state: string;
      video: HTMLVideoElement | null;
      stats: Snapshot['stats'];
      recordedEvents: string[];
    };
    const video = element.video;
    return {
      state: element.state,
      hasVideo: video !== null,
      paused: video ? video.paused : null,
      currentTime: video?.currentTime ?? 0,
      duration: video?.duration ?? 0,
      videoWidth: video?.videoWidth ?? 0,
      stats: element.stats,
      events: [...element.recordedEvents],
    };
  }, id);

/** Waits until the element reports a state. */
export const waitForState = async (page: Scope, id: string, state: string, timeout = 20_000): Promise<void> => {
  await expect.poll(async () => (await snapshot(page, id)).state, { timeout, message: `#${id} should become ${state}` }).toBe(state);
};

/**
 * Waits until a video that isn't playing has preloaded: `paused`, with its first frame. The native engine preloads
 * metadata only, so there it stays `loading`. Why: docs/adr/2026-12-01-native-hls-preloads-metadata-only.md
 */
export const waitForPreload = async (page: Scope, id: string, timeout = 20_000): Promise<void> => {
  await expect
    .poll(
      async () => {
        const { state, stats } = await snapshot(page, id);
        return state === 'paused' || (stats?.engine === 'native' && state === 'loading');
      },
      { timeout, message: `#${id} should preload` },
    )
    .toBe(true);
};

/** Waits until the playhead has moved past `seconds`. */
export const waitForTime = async (page: Scope, id: string, seconds: number, timeout = 30_000): Promise<void> => {
  await expect.poll(async () => (await snapshot(page, id)).currentTime, { timeout }).toBeGreaterThan(seconds);
};

export const scrollTo = async (page: Scope, y: number): Promise<void> => {
  await page.evaluate((y) => window.scrollTo(0, y), y);
};

/** Console errors and uncaught exceptions, to assert a test stayed clean. */
export const trackErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
};
