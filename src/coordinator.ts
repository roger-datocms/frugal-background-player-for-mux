/**
 * State shared by every player on the page: the last measured bandwidth, and a queue that lets only one off-screen
 * player preload at a time. Without the queue, several players that come near the viewport together split the
 * connection, and none of them is ready when the visitor arrives.
 */

/** Where the bandwidth measurement survives page navigations within a tab. */
const STORAGE_KEY = 'frugal-background-player:bandwidth';

/** A preload slot is given up after this long even if its player never reports back, so the queue can't stall. */
const SLOT_TIMEOUT_MS = 8000;

type Waiter = { start: () => void; distance: () => number };

let bandwidthEstimate: number | null = null;
let isSlotTaken = false;
const waiters: Waiter[] = [];

/** A positive, finite number of bits per second, or null. */
const validEstimate = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/** The measurement an earlier page of this tab left behind. Storage can be blocked, so failures count as "none". */
const storedEstimate = (): number | null => {
  try {
    return validEstimate(Number(globalThis.sessionStorage?.getItem(STORAGE_KEY)));
  } catch {
    return null;
  }
};

/** The browser's own estimate (Network Information API, Chromium only), in bits per second. */
const browserEstimate = (): number | null => {
  const downlink = (globalThis.navigator as (Navigator & { connection?: { downlink?: number } }) | undefined)?.connection?.downlink;
  return validEstimate(typeof downlink === 'number' ? downlink * 1_000_000 : null);
};

/**
 * Bits per second a new player can expect, without spending any video bytes to find out. In order of trust: what a
 * player on this page measured, what a player on an earlier page of this tab measured, what the browser reports.
 *
 * @returns null when nothing is known, which makes the player start from the playlist's first rendition
 */
export const getBandwidthEstimate = (): number | null => bandwidthEstimate ?? storedEstimate() ?? browserEstimate();

/** Records a player's bandwidth measurement for the players that mount after it, on this page and the next. */
export const setBandwidthEstimate = (bitsPerSecond: number): void => {
  const estimate = validEstimate(bitsPerSecond);
  if (estimate === null) return;
  bandwidthEstimate = estimate;
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, String(Math.round(estimate)));
  } catch {
    // Storage is blocked or full: the in-page value still serves this page.
  }
};

/** Hands the free slot to the waiting player closest to the viewport. */
const startNext = (): void => {
  if (isSlotTaken || !waiters.length) return;
  const next = waiters.reduce((closest, waiter) => (waiter.distance() < closest.distance() ? waiter : closest));
  waiters.splice(waiters.indexOf(next), 1);
  isSlotTaken = true;
  next.start();
};

/**
 * Asks for the page-wide preload slot.
 *
 * @param distance - Current distance of the player from the viewport in pixels; the closest waiter goes first
 * @param onReady - Called when the player may start preloading
 * @returns A function that gives the slot (or the place in the queue) back. Safe to call more than once.
 */
export const requestPreloadSlot = (distance: () => number, onReady: () => void): (() => void) => {
  let isDone = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const waiter: Waiter = {
    distance,
    start: () => {
      timeout = setTimeout(release, SLOT_TIMEOUT_MS);
      onReady();
    },
  };
  const release = (): void => {
    if (isDone) return;
    isDone = true;
    const queued = waiters.indexOf(waiter);
    if (queued !== -1) {
      waiters.splice(queued, 1);
      return;
    }
    clearTimeout(timeout);
    isSlotTaken = false;
    startNext();
  };
  waiters.push(waiter);
  startNext();
  return release;
};

/** Clears all shared state. For tests. */
export const resetCoordinator = (): void => {
  bandwidthEstimate = null;
  try {
    globalThis.sessionStorage?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
  isSlotTaken = false;
  waiters.length = 0;
};
