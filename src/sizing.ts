/** One quality level of a stream. */
export type Rendition = { width: number; height: number; bitrate: number };

/** A rendition this much narrower than the box still looks sharp, and often halves the bytes. */
const UPSCALE_TOLERANCE = 0.85;

/**
 * Device pixels a rendition must be wide to fill the box sharply with `object-fit: cover`.
 *
 * @param box - Rendered size of the element in CSS pixels
 * @param aspect - Width ÷ height of the video
 * @param dpr - Device pixel ratio to serve, already capped by the caller
 */
export const requiredWidth = (box: { width: number; height: number }, aspect: number, dpr: number): number =>
  // Cover scales the video until both sides fill the box, so the wider requirement wins.
  Math.max(box.width, box.height * aspect) * dpr;

/**
 * Picks the highest rendition worth playing in a box: the smallest one that fills it, within the tolerance.
 *
 * @param renditions - Ordered from lowest to highest quality, as hls.js orders its levels
 * @param neededWidth - Result of {@link requiredWidth}
 * @param maxTier - Upper limit on the shorter side, or null for none
 * @returns Index into `renditions`; 0 when the list is empty
 */
export const pickCapIndex = (renditions: readonly Rendition[], neededWidth: number, maxTier: number | null): number => {
  const allowed = renditions
    .map((rendition, index) => ({ rendition, index }))
    .filter(({ rendition }) => maxTier === null || Math.min(rendition.width, rendition.height) <= maxTier);
  const highest = allowed[allowed.length - 1];
  if (!highest) return 0;
  // Renditions without a declared size can't be compared: allow them all.
  if (allowed.some(({ rendition }) => !rendition.width)) return highest.index;
  return (allowed.find(({ rendition }) => rendition.width >= neededWidth * UPSCALE_TOLERANCE) ?? highest).index;
};

/**
 * Megabytes a loop takes once it is fully buffered at a rendition's bitrate.
 *
 * @param seconds - Loop duration
 * @param bitrate - Bits per second
 */
export const loopMegabytes = (seconds: number, bitrate: number): number => (seconds * bitrate) / 8 / 1_000_000;

/**
 * Parses `RESOLUTION` and `BANDWIDTH` out of an HLS multivariant playlist, lowest bitrate first. Used where hls.js
 * doesn't run (native HLS), to choose a resolution limit before the browser takes over.
 */
export const parsePlaylistRenditions = (playlist: string): Rendition[] =>
  [...playlist.matchAll(/^#EXT-X-STREAM-INF:(.*)$/gm)]
    .map(([, attributes = '']) => {
      const [, width, height] = attributes.match(/RESOLUTION=(\d+)x(\d+)/) ?? [];
      const bitrate = attributes.match(/(?:^|,)BANDWIDTH=(\d+)/)?.[1];
      return { width: Number(width ?? 0), height: Number(height ?? 0), bitrate: Number(bitrate ?? 0) };
    })
    .sort((a, b) => a.bitrate - b.bitrate);
