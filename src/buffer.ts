/** The part of `TimeRanges` these helpers read; plain objects work in tests. */
export type Ranges = { length: number; start(index: number): number; end(index: number): number };

/** Holes shorter than this between two buffered ranges play through, so they count as buffered. */
const GAP_TOLERANCE = 0.3;

/** Seconds of media buffered ahead of `time`, reading across tolerable holes. */
export const bufferedAhead = (ranges: Ranges, time: number): number => {
  let end = time;
  for (let index = 0; index < ranges.length; index += 1) {
    if (ranges.start(index) <= end + GAP_TOLERANCE && ranges.end(index) > end) end = ranges.end(index);
  }
  return end - time;
};

/**
 * True when the whole media is buffered, so a loop never needs the network again.
 *
 * @param duration - Media duration in seconds
 */
export const isFullyBuffered = (ranges: Ranges, duration: number): boolean =>
  Number.isFinite(duration) && duration > 0 && ranges.length > 0 && bufferedAhead(ranges, 0) >= duration - GAP_TOLERANCE;
