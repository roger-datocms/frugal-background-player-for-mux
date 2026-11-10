/**
 * State shared by every player on the page: the last measured bandwidth, and a queue that lets only one off-screen
 * player preload at a time. Without the queue, several players that come near the viewport together split the
 * connection, and none of them is ready when the visitor arrives.
 */

/** A preload slot is given up after this long even if its player never reports back, so the queue can't stall. */
const SLOT_TIMEOUT_MS = 8000;

type Waiter = { start: () => void; distance: () => number };

let bandwidthEstimate: number | null = null;
let isSlotTaken = false;
const waiters: Waiter[] = [];

/** Bits per second the last player measured, or null before any measurement. New players start from it. */
export const getBandwidthEstimate = (): number | null => bandwidthEstimate;

/** Records a player's bandwidth measurement for the players that mount after it. */
export const setBandwidthEstimate = (bitsPerSecond: number): void => {
  if (Number.isFinite(bitsPerSecond) && bitsPerSecond > 0) bandwidthEstimate = bitsPerSecond;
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
  isSlotTaken = false;
  waiters.length = 0;
};
