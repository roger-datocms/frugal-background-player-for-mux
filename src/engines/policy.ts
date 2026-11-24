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
/** Delays before retrying after the network failed. */
export const NETWORK_RETRY_DELAYS_MS = [2000, 6000];

/** Device pixel ratio to serve. */
export const servedDpr = (): number => Math.min(globalThis.devicePixelRatio || 1, MAX_DPR);
