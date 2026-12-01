import { describe, expect, it } from 'vitest';
import { affordableLevel, nextForwardFlush, planRepair, type BufferedSegment } from '../../src/engines/repair.js';

/** Five-second segments at these levels, by sequence number. */
const loop = (...levels: number[]): Map<number, BufferedSegment> => new Map(levels.map((level, sn) => [sn, { level, start: sn * 5, end: sn * 5 + 5 }]));
/** Levels at 0.5, 1, 2 and 4 Mbit/s; all loaded unless listed. */
const ladder = (unloaded: number[] = []) => [500_000, 1_000_000, 2_000_000, 4_000_000].map((bitrate, index) => ({ bitrate, isLoaded: !unloaded.includes(index) }));
const FAST = 100_000_000;

describe('affordableLevel', () => {
  it('takes the highest level within the ceiling that the rate sustains with headroom', () => {
    expect(affordableLevel([500_000, 1_000_000, 2_000_000], FAST, 1)).toBe(1);
    expect(affordableLevel([500_000, 1_000_000, 2_000_000], 300_000, 2)).toBe(-1);
  });
});

describe('planRepair', () => {
  it('repairs the segments below the best level in the loop', () => {
    expect(planRepair(loop(0, 2, 2), ladder(), FAST, 3, false)).toEqual({ target: 2, wanted: 2, sns: [0] });
  });

  it('never goes above the size ceiling or what the connection sustains', () => {
    expect(planRepair(loop(0, 3, 3), ladder(), FAST, 2, false)?.target).toBe(2);
    expect(planRepair(loop(0, 3, 3), ladder(), 2_000_000, 3, false)?.target).toBe(1);
  });

  it('falls back to the highest loaded level when the target was never loaded', () => {
    // The connection sustains level 2, but the loop only visited 0 and 3: level 2's segment URLs are unknown.
    expect(planRepair(loop(0, 3, 0), ladder([2]), 3_000_000, 3, false)).toEqual({ target: 1, wanted: 2, sns: [0, 2] });
    expect(planRepair(loop(0, 1), ladder([1, 2, 3]), FAST, 3, false)).toBeNull();
  });

  it('on Chromium, refetches everything from the first low segment on that is not at the target', () => {
    // Segment 2 is above the target and after the low one: the forward flush drops it, so it comes back at the
    // target, from the cache.
    expect(planRepair(loop(2, 0, 3, 2), ladder(), 3_000_000, 3, true)).toEqual({ target: 2, wanted: 2, sns: [1, 2] });
    expect(planRepair(loop(2, 0, 2, 2), ladder(), FAST, 2, true)).toEqual({ target: 2, wanted: 2, sns: [1] });
  });

  it('leaves a loop alone when nothing is below the target, or it has a single segment', () => {
    expect(planRepair(loop(2, 2, 2), ladder(), FAST, 3, false)).toBeNull();
    expect(planRepair(loop(0), ladder(), FAST, 3, false)).toBeNull();
  });
});

describe('nextForwardFlush', () => {
  const segments = [...loop(0, 0, 0, 0).values()];

  it('drops everything from the start when the playhead is well before it', () => {
    expect(nextForwardFlush(10, 3, segments, 1)).toEqual({ start: 10, end: Number.POSITIVE_INFINITY });
  });

  it('never drops the segment playing: first only the part behind it, the rest after the wrap', () => {
    // Repairing from 0 while segment 2 plays: drop 0 to 10 now, keep 10 onwards.
    expect(nextForwardFlush(0, 12, segments, 1)).toEqual({ start: 0, end: 10 });
    // After the wrap, the playhead is before 10: drop the rest.
    expect(nextForwardFlush(10, 0.5, segments, 1)).toEqual({ start: 10, end: Number.POSITIVE_INFINITY });
  });

  it('waits while the playhead is in, or about to enter, the first segment to drop', () => {
    expect(nextForwardFlush(10, 9.5, segments, 1)).toBeNull();
    expect(nextForwardFlush(10, 12, segments, 1)).toBeNull();
    expect(nextForwardFlush(0, 3, segments, 1)).toBeNull();
  });
});
