/** Resolution tiers Mux accepts for `max_resolution`. Any other value gets an HTTP 400. */
export const MUX_TIERS = [270, 360, 480, 540, 720, 1080, 1440, 2160] as const;

/** Where a video comes from: a Mux playback ID, or any HLS playlist URL. */
export type Source =
  | {
      kind: 'mux';
      playbackId: string;
      /** `mux.com`, or a Mux custom domain (`stream.` and `image.` are prefixed). */
      domain: string;
      /** Clip bounds in seconds of the original asset (Mux instant clipping). */
      clipStart: number | null;
      clipEnd: number | null;
    }
  | { kind: 'url'; url: string };

/**
 * Parses a tier like `720p` (or `720`) into its number.
 *
 * @returns The tier, or null when Mux would reject the value
 */
export const parseTier = (value: string | null): number | null => {
  const tier = Number.parseInt(value ?? '', 10);
  return (MUX_TIERS as readonly number[]).includes(tier) ? tier : null;
};

/**
 * The smallest Mux tier that keeps a rendition of the given size in the playlist.
 * Mux names tiers after the shorter side: 466×624 is within `480p`, 598×646 needs `720p`.
 */
export const tierForSize = (width: number, height: number): number => {
  const shorter = Math.min(width, height);
  return MUX_TIERS.find((tier) => tier >= shorter) ?? MUX_TIERS[MUX_TIERS.length - 1]!;
};

/**
 * Builds the HLS playlist URL of a source.
 *
 * @param maxTier - Highest rendition tier to keep in the playlist (Mux sources only)
 */
export const streamUrl = (source: Source, maxTier: number | null): string => {
  if (source.kind === 'url') return source.url;
  const url = new URL(`https://stream.${source.domain}/${encodeURIComponent(source.playbackId)}.m3u8`);
  if (maxTier !== null) url.searchParams.set('max_resolution', `${maxTier}p`);
  if (source.clipStart !== null) url.searchParams.set('asset_start_time', String(source.clipStart));
  if (source.clipEnd !== null) url.searchParams.set('asset_end_time', String(source.clipEnd));
  return url.toString();
};

/**
 * Builds the URL of the frame the video starts on, as a WebP image. Showing it as the poster makes the switch to the
 * video invisible.
 *
 * @param cssWidth - Rendered width of the element in CSS pixels
 * @param dpr - Device pixel ratio to serve, already capped by the caller
 * @returns The URL, or null for sources without a thumbnail service
 */
export const posterUrl = (source: Source, cssWidth: number, dpr: number): string | null => {
  if (source.kind === 'url') return null;
  // Steps of 160 px keep the CDN cache warm across similar layouts. Mux upscales past the source size, so cap it.
  const width = Math.min(1920, Math.max(320, Math.ceil((cssWidth * dpr) / 160) * 160));
  const url = new URL(`https://image.${source.domain}/${encodeURIComponent(source.playbackId)}/thumbnail.webp`);
  url.searchParams.set('time', String(source.clipStart ?? 0));
  url.searchParams.set('width', String(width));
  return url.toString();
};
