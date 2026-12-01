import { parseTier, type Source } from './mux.js';

/** Everything the element reads from its attributes, with defaults applied. */
export type Options = {
  source: Source | null;
  /** On screen at page load (a hero): mount at once and fetch the poster with high priority. */
  isPriority: boolean;
  /** `segment`: preload the first segment once near the viewport. `none`: load nothing until visible. */
  preload: 'segment' | 'none';
  /** IntersectionObserver margin inside which the player exists. */
  mountMargin: string;
  /**
   * IntersectionObserver margin outside which the player is destroyed. Null (the default) never destroys it for
   * being far away: what it downloaded stays until the browser evicts it, so coming back costs nothing.
   */
  unloadMargin: string | null;
  /** Share of the element (or of the viewport, for tall elements) that must be visible to play. */
  playThreshold: number;
  /** Seconds to keep buffered ahead while playing. */
  bufferSeconds: number;
  /** Highest rendition tier to play, by its shorter side. */
  maxTier: number;
  /** Loops estimated above this many megabytes are not kept whole in memory. */
  maxLoopMegabytes: number;
  isLooping: boolean;
  /** Download a separate audio track (fMP4 streams). The video stays muted either way. */
  isAudioIncluded: boolean;
  isPausedByUser: boolean;
  /** Custom poster URL, or null for the automatic one. */
  poster: string | null;
  /** Show no poster at all. */
  isPosterHidden: boolean;
  /** `width / height` of the video, to reserve space before the poster loads. */
  aspectRatio: { width: number; height: number } | null;
  /** Show only the poster to visitors who prefer reduced motion, or who asked to save data. */
  shouldRespectReducedMotion: boolean;
  shouldRespectSaveData: boolean;
  /** Show no message on the element when every engine failed. */
  isErrorMessageHidden: boolean;
  isDebug: boolean;
};

export const DEFAULTS = {
  mountMargin: '200%',
  unloadMargin: null,
  playThreshold: 0.5,
  bufferSeconds: 10,
  maxTier: 2160,
  maxLoopMegabytes: 128,
  iphoneLoopMegabytes: 64,
} as const;

/**
 * Default loop memory: iPhones let a player hold about 75 MB, other browsers 135 MB or more
 * (docs/adr/2026-12-01-loops-up-to-64-mb-on-iphones-128-mb-elsewhere.md).
 */
const defaultLoopMegabytes = (): number =>
  /iPhone|iPod/.test(globalThis.navigator?.userAgent ?? '') ? DEFAULTS.iphoneLoopMegabytes : DEFAULTS.maxLoopMegabytes;

/** Attributes that change what is streamed; changing one reloads the player. */
export const SOURCE_ATTRIBUTES = ['playback-id', 'src', 'clip-start', 'clip-end', 'custom-domain', 'max-resolution'] as const;

/** Every attribute the element reacts to. */
export const OBSERVED_ATTRIBUTES = [
  ...SOURCE_ATTRIBUTES,
  'priority',
  'preload',
  'mount-margin',
  'unload-margin',
  'play-threshold',
  'buffer',
  'max-loop-memory',
  'no-loop',
  'include-audio',
  'paused',
  'poster',
  'no-poster',
  'aspect-ratio',
  'respect-reduced-motion',
  'respect-save-data',
  'hide-error-message',
  'debug',
] as const;

/** A bare hostname. Anything else in `custom-domain` (`@`, `/`, `?`) could point the requests at another host. */
const HOSTNAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

/** A finite number at or above `min`, or the fallback. */
const numberOr = (value: string | null, fallback: number, min = 0): number => {
  const parsed = Number(value);
  return value !== null && value.trim() !== '' && Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
};

/** A non-negative number of seconds, or null. */
const secondsOrNull = (value: string | null): number | null => {
  const parsed = numberOr(value, Number.NaN);
  return Number.isNaN(parsed) ? null : parsed;
};

/**
 * Normalizes a margin to one IntersectionObserver accepts: `2` and `200%` both mean two viewports, `600px` stays.
 * Returns the fallback for anything else, because an invalid `rootMargin` makes the observer throw.
 */
export const parseMargin = (value: string | null, fallback: string): string => {
  const trimmed = (value ?? '').trim();
  if (/^\d+(\.\d+)?(px|%)$/.test(trimmed)) return trimmed;
  if (/^\d+(\.\d+)?$/.test(trimmed)) return `${Number(trimmed) * 100}%`;
  return fallback;
};

/** Compares two margins of the same unit; mixed units can't be compared, so they count as fine. */
const isMarginLarger = (a: string, b: string): boolean =>
  a.slice(-1) !== b.slice(-1) || Number.parseFloat(a) > Number.parseFloat(b);

/** Parses a CSS `aspect-ratio` value (`16/9`, `16 / 9` or `1.78`) into a ratio. */
export const parseAspectRatio = (value: string | null): Options['aspectRatio'] => {
  const [width, height = '1'] = (value ?? '').split('/').map((part) => part.trim());
  const ratio = { width: Number(width), height: Number(height) };
  return ratio.width > 0 && ratio.height > 0 ? ratio : null;
};

/**
 * Reads the element's attributes into {@link Options}.
 *
 * @param get - `element.getAttribute`
 */
export const readOptions = (get: (name: string) => string | null): Options => {
  // Frameworks that can't remove an attribute write `paused="false"`; treat that as absent.
  const has = (name: string): boolean => {
    const value = get(name);
    return value !== null && value.trim().toLowerCase() !== 'false';
  };
  const playbackId = get('playback-id')?.trim();
  const src = get('src')?.trim();
  const customDomain = get('custom-domain')?.trim() ?? '';
  const clipStart = secondsOrNull(get('clip-start'));
  const clipEnd = secondsOrNull(get('clip-end'));
  const source: Source | null = playbackId
    ? {
        kind: 'mux',
        playbackId,
        domain: HOSTNAME.test(customDomain) ? customDomain : 'mux.com',
        clipStart,
        // An end at or before the start would make an empty clip; ignore it.
        clipEnd: clipEnd !== null && clipEnd > (clipStart ?? 0) ? clipEnd : null,
      }
    : src
      ? { kind: 'url', url: src }
      : null;
  const mountMargin = parseMargin(get('mount-margin'), DEFAULTS.mountMargin);
  const requestedUnloadMargin = get('unload-margin');
  const unloadMargin = requestedUnloadMargin === null ? null : parseMargin(requestedUnloadMargin, '300%');
  return {
    source,
    isPriority: has('priority'),
    preload: get('preload') === 'none' ? 'none' : 'segment',
    mountMargin,
    // Unloading inside the mount zone would mount and unload in a loop, so fall back to mounting distance + 1 viewport.
    unloadMargin: unloadMargin === null || isMarginLarger(unloadMargin, mountMargin)
      ? unloadMargin
      : `${Number.parseFloat(mountMargin) + (mountMargin.endsWith('%') ? 100 : 1000)}${mountMargin.endsWith('%') ? '%' : 'px'}`,
    playThreshold: Math.min(1, numberOr(get('play-threshold'), DEFAULTS.playThreshold, 0.01)),
    bufferSeconds: numberOr(get('buffer'), DEFAULTS.bufferSeconds, 1),
    maxTier: parseTier(get('max-resolution')) ?? DEFAULTS.maxTier,
    maxLoopMegabytes: numberOr(get('max-loop-memory'), defaultLoopMegabytes()),
    isLooping: !has('no-loop'),
    isAudioIncluded: has('include-audio'),
    isPausedByUser: has('paused'),
    poster: get('poster')?.trim() || null,
    isPosterHidden: has('no-poster'),
    aspectRatio: parseAspectRatio(get('aspect-ratio')),
    // Customers want background videos to play for everyone, so honouring these preferences is opt-in.
    shouldRespectReducedMotion: has('respect-reduced-motion'),
    shouldRespectSaveData: has('respect-save-data'),
    isErrorMessageHidden: has('hide-error-message'),
    isDebug: has('debug'),
  };
};
