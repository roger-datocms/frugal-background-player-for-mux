/** Buffering and quality policy shared by every engine that controls its own downloads. */

/** Buffer target before playback: any value below one segment loads exactly the first segment. */
export const PRELOAD_SECONDS = 2;
/** Device pixel ratios above this add bytes that nobody sees in a background video. */
export const MAX_DPR = 2;
/** A stall only counts as a missing buffer when less than this is buffered ahead; seeks stall briefly too. */
export const STALL_BUFFER_SECONDS = 0.5;
/** Largest gap between the playhead and the start of the buffer that a not-yet-played video skips. */
export const START_GAP_SECONDS = 0.5;
/**
 * Share of the estimated bandwidth a rendition may use when a visitor is waiting for the first frame. At 0.4, a
 * 5-second segment arrives within 2 seconds. A loop keeps its first rendition, so this trades sharpness for a
 * quick start on slow connections.
 */
export const QUICK_START_HEADROOM = 0.4;
/** Chromium reports at most 10 Mbit/s. An estimate at that ceiling only says "fast", so it sets no start limit. */
export const UNLIMITED_ESTIMATE = 10_000_000;
/** A rendition is affordable when its bitrate fits in this share of the measured bandwidth (hls.js's own factor). */
export const UPGRADE_HEADROOM = 0.7;
/**
 * A segment whose first byte arrives this soon came from the browser's cache: a CDN takes tens of milliseconds. Such a
 * download says nothing about the network, so it never counts as a bandwidth sample.
 */
export const CACHED_FIRST_BYTE_MS = 10;
/** How many of the latest network downloads must sustain a rendition before a kept loop is repaired up to it. */
export const PROVEN_SAMPLES = 3;
/**
 * Delays before retrying a failed request while no media has arrived yet. Short, because the browser's own players
 * may succeed where an engine can't (a blocked request, a proxy), so they get their turn soon.
 */
const START_RETRY_DELAYS_MS = [2000, 6000];
/**
 * Once media has arrived, the connection has worked, so a failure is an outage that no other player would survive
 * either. Mux Player's backoff: about a minute in all.
 */
const OUTAGE_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16_000, 30_000];
/** Mux answers 412 while it is still preparing a video. Mux Player's delays: about five minutes in all. */
const NOT_READY_RETRY_DELAYS_MS = [5000, 60_000, 60_000, 60_000, 60_000, 60_000];

/**
 * How long to wait before retrying a failed request, or null when retrying won't help: after the last attempt, and
 * for a 4xx (a wrong ID, a deleted video, an expired token).
 *
 * @param status - The HTTP status, or 0 when there was no response (offline, DNS, timeout)
 * @param attempt - Retries made since the last success
 * @param hasMedia - A media segment has arrived on this connection
 */
export const retryDelay = (status: number, attempt: number, hasMedia: boolean): number | null => {
  if (status === 412) return NOT_READY_RETRY_DELAYS_MS[attempt] ?? null;
  if (status !== 0 && status < 500 && status !== 408 && status !== 429) return null;
  return (hasMedia ? OUTAGE_RETRY_DELAYS_MS : START_RETRY_DELAYS_MS)[attempt] ?? null;
};

/** Device pixel ratio to serve. */
export const servedDpr = (): number => Math.min(globalThis.devicePixelRatio || 1, MAX_DPR);
