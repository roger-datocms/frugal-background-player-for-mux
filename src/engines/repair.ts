import { UPGRADE_HEADROOM } from './policy.js';

/** A buffered segment: its level and media time span. */
export type BufferedSegment = { level: number; start: number; end: number };

/** What the repair needs to know about a level: its bitrate, and whether hls.js has loaded its playlist. */
export type RepairLevel = { bitrate: number; isLoaded: boolean };

/** Highest level up to `ceiling` whose bitrate fits in the headroom of `rate`, or -1. */
export const affordableLevel = (bitrates: number[], rate: number, ceiling: number): number =>
  bitrates.reduce((best, bitrate, index) => (index <= ceiling && bitrate <= rate * UPGRADE_HEADROOM ? index : best), -1);

/**
 * Plans a kept loop's one repair: the level to converge to, and the segments to fetch again at it.
 *
 * The target is the highest level in the loop, within `ceiling`, that `rate` sustains. Its segment URLs are known
 * only once hls.js has loaded its playlist, so an unloaded target falls back to the highest loaded level below it.
 * Chromium drops frames where a segment is appended before one it already holds (crbug 336839131), so there the
 * buffer is dropped forward from the first segment to repair: every segment from it on that isn't at the target
 * is fetched again, above-target ones included.
 *
 * @param segments - Buffered segments by sequence number
 * @param levels - The stream's levels, lowest first
 * @param rate - Bits per second the connection proved (the slowest of the latest network downloads)
 * @param ceiling - Highest level the element's size justifies
 * @returns The plan, or null when nothing needs repairing. `wanted` is the target before any fallback.
 */
export const planRepair = (
  segments: Map<number, BufferedSegment>,
  levels: RepairLevel[],
  rate: number,
  ceiling: number,
  isChromium: boolean,
): { target: number; wanted: number; sns: number[] } | null => {
  // A segment that is always playing or due can't be swapped safely.
  if (segments.size < 2) return null;
  const highest = Math.max(...[...segments.values()].map(({ level }) => level));
  const wanted = affordableLevel(levels.map(({ bitrate }) => bitrate), rate, Math.min(ceiling, highest));
  let target = wanted;
  while (target >= 0 && !levels[target]?.isLoaded) target -= 1;
  if (target < 0) return null;
  const below = [...segments].filter(([, { level }]) => level < target);
  if (!below.length) return null;
  if (!isChromium) return { target, wanted, sns: below.map(([sn]) => sn) };
  const from = Math.min(...below.map(([, { start }]) => start));
  const sns = [...segments].filter(([, { level, start }]) => start >= from && level !== target).map(([sn]) => sn);
  return { target, wanted, sns };
};

/**
 * Chromium's next forward flush. The buffer from `from` on must go, but never the segment playing, nor one due
 * within `lead` seconds: while the playhead is past `from`, only the part behind its segment goes now, and the rest
 * once the loop has wrapped.
 *
 * @param from - Start of the earliest buffered media still to drop
 * @param time - The playhead
 * @param segments - The buffered segments' spans
 * @param lead - Seconds before a segment plays during which it is left alone
 * @returns The range to flush now (`end` is Infinity for the last one), or null to wait
 */
export const nextForwardFlush = (from: number, time: number, segments: BufferedSegment[], lead: number): { start: number; end: number } | null => {
  if (time < from - lead) return { start: from, end: Number.POSITIVE_INFINITY };
  // The segment the playhead is in, or the last one before it when it sits in a gap.
  const playing = segments.filter(({ start }) => start <= time).reduce<BufferedSegment | null>((latest, segment) => (!latest || segment.start > latest.start ? segment : latest), null);
  if (!playing || playing.start <= from) return null;
  return { start: from, end: playing.start };
};
