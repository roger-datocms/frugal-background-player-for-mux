/** A stream that needs a feature the micro engine doesn't have, such as live or encryption. */
export class UnsupportedStreamError extends Error {}

/** One rendition of a multivariant playlist. */
export type Variant = {
  uri: string;
  width: number;
  height: number;
  bitrate: number;
  /** The `CODECS` attribute, or an empty string. */
  codecs: string;
  /** The `AUDIO` group: its audio lives in a separate rendition, not in these segments. */
  audioGroup: string | null;
};

/**
 * One media segment, on the playlist's timeline in seconds. `discontinuity` counts the `EXT-X-DISCONTINUITY` tags
 * before it: segments with the same count share one timestamp clock.
 */
export type Segment = { uri: string; start: number; duration: number; discontinuity: number; initUri: string | null };

/** A video-on-demand media playlist. */
export type MediaPlaylist = {
  segments: Segment[];
  /** The first `EXT-X-MAP` init segment (fMP4), or null for MPEG-TS. Each segment names its own. */
  initUri: string | null;
  duration: number;
};

/** Parses a quoted-string-aware HLS attribute list (`A=1,B="x,y"`). */
const parseAttributes = (list: string): Record<string, string> => {
  const attributes: Record<string, string> = {};
  for (const [, key, quoted, plain] of list.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)) attributes[key!] = quoted ?? plain ?? '';
  return attributes;
};

/** The non-empty lines of a playlist, trimmed. */
const linesOf = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * Parses a multivariant playlist, keeping the playlist's order (Mux lists a middle rendition first).
 * A media playlist given directly becomes a single variant of unknown size.
 *
 * @param baseUrl - URL the playlist came from, to resolve relative URIs
 */
export const parseMultivariant = (text: string, baseUrl: string): Variant[] => {
  const lines = linesOf(text);
  if (lines[0] !== '#EXTM3U') throw new Error('not an HLS playlist');
  if (!lines.some((line) => line.startsWith('#EXT-X-STREAM-INF:'))) return [{ uri: baseUrl, width: 0, height: 0, bitrate: 0, codecs: '', audioGroup: null }];
  const variants: Variant[] = [];
  lines.forEach((line, index) => {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) return;
    const uri = lines[index + 1];
    if (!uri || uri.startsWith('#')) return;
    const attributes = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
    const [width = 0, height = 0] = (attributes.RESOLUTION ?? '').split('x').map(Number);
    variants.push({ uri: new URL(uri, baseUrl).href, width, height, bitrate: Number(attributes.BANDWIDTH) || 0, codecs: attributes.CODECS ?? '', audioGroup: attributes.AUDIO ?? null });
  });
  return variants;
};

/**
 * Parses a VOD media playlist. Rejects what the micro engine doesn't handle: live streams, encryption and byte
 * ranges. Discontinuities are kept: each one starts a new timestamp timeline.
 *
 * @param baseUrl - URL the playlist came from, to resolve relative URIs
 */
export const parseMediaPlaylist = (text: string, baseUrl: string): MediaPlaylist => {
  const lines = linesOf(text);
  if (lines[0] !== '#EXTM3U') throw new Error('not an HLS playlist');
  if (!lines.includes('#EXT-X-ENDLIST')) throw new UnsupportedStreamError('live stream');
  const segments: Segment[] = [];
  let initUri: string | null = null;
  let duration = 0;
  let pendingDuration: number | null = null;
  let discontinuity = 0;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) pendingDuration = Number.parseFloat(line.slice('#EXTINF:'.length));
    else if (line.startsWith('#EXT-X-MAP:')) {
      const attributes = parseAttributes(line.slice('#EXT-X-MAP:'.length));
      if (attributes.BYTERANGE || !attributes.URI) throw new UnsupportedStreamError('EXT-X-MAP with a byte range');
      initUri = new URL(attributes.URI, baseUrl).href;
    } else if (line.startsWith('#EXT-X-KEY:') && parseAttributes(line.slice('#EXT-X-KEY:'.length)).METHOD !== 'NONE') {
      throw new UnsupportedStreamError('encrypted stream');
    } else if (line === '#EXT-X-DISCONTINUITY') {
      discontinuity += 1;
    } else if (line.startsWith('#EXT-X-BYTERANGE') || line.startsWith('#EXT-X-GAP')) {
      throw new UnsupportedStreamError(`unsupported tag ${line.split(':')[0]}`);
    } else if (!line.startsWith('#')) {
      if (pendingDuration === null || !Number.isFinite(pendingDuration) || pendingDuration <= 0) throw new Error('segment without a duration');
      segments.push({ uri: new URL(line, baseUrl).href, start: duration, duration: pendingDuration, discontinuity, initUri });
      duration += pendingDuration;
      pendingDuration = null;
    }
  }
  if (!segments.length) throw new Error('empty playlist');
  return { segments, initUri, duration };
};
