import type { PlayerState } from './controller.js';

/** Rendition tiers `maxResolution` accepts. `2160p` is Mux's highest, so it lifts the cap. */
export type MaxResolution = '270p' | '360p' | '480p' | '540p' | '720p' | '1080p' | '1440p' | '2160p';

/**
 * The element's attributes as framework props, in camelCase. Each one maps to the attribute of the same name in
 * kebab-case; the README's attribute table documents them.
 */
export type BackgroundPlayerProps = {
  playbackId?: string;
  src?: string;
  priority?: boolean;
  clipStart?: number;
  clipEnd?: number;
  maxResolution?: MaxResolution;
  buffer?: number;
  preload?: 'segment' | 'none';
  /** A share of the viewport (`2`, `'200%'`) or pixels (`'800px'`). */
  mountMargin?: string | number;
  /** Like `mountMargin`. Leave it out to keep players loaded. */
  unloadMargin?: string | number;
  playThreshold?: number;
  /** As in CSS `aspect-ratio`: `'16/9'` or `'1.78'`. */
  aspectRatio?: string;
  /** A poster URL. Leave it out for Mux's automatic poster. */
  poster?: string;
  /** Show no poster at all. */
  noPoster?: boolean;
  paused?: boolean;
  noLoop?: boolean;
  includeAudio?: boolean;
  /** Poster only, for visitors who prefer reduced motion. */
  respectReducedMotion?: boolean;
  /** Poster only, for visitors who asked to save data. */
  respectSaveData?: boolean;
  /** Show no message on the element when the video can't play. */
  hideErrorMessage?: boolean;
  maxLoopMemory?: number;
  customDomain?: string;
  debug?: boolean;
  /** Experimental: `'micro'` plays with the built-in micro engine instead of hls.js. */
  engine?: 'micro' | 'hls.js' | 'native';
};

/** `detail` of the element's `statechange` event. Wrappers also report the state at mount, with `previous: null`. */
export type StateChangeDetail = { state: PlayerState; previous: PlayerState | null };

/** `detail` of the element's `error` event. */
export type ErrorDetail = { reason: string };
/**
 * Fired with `debug` on, for the page's own error reporting: `fallback` when an engine failed and the next one took
 * over, `failure` when the last one failed too.
 */
export type DebugDetail = {
  type: 'fallback' | 'failure';
  reason: string;
  engine: 'micro' | 'hls.js' | 'native' | 'mp4';
  nextEngine: 'native' | 'mp4' | null;
};

/** Every prop, with its attribute. Kept in step with `OBSERVED_ATTRIBUTES` by a unit test. */
export const PROP_ATTRIBUTES = {
  playbackId: 'playback-id',
  src: 'src',
  priority: 'priority',
  clipStart: 'clip-start',
  clipEnd: 'clip-end',
  maxResolution: 'max-resolution',
  buffer: 'buffer',
  preload: 'preload',
  mountMargin: 'mount-margin',
  unloadMargin: 'unload-margin',
  playThreshold: 'play-threshold',
  aspectRatio: 'aspect-ratio',
  poster: 'poster',
  noPoster: 'no-poster',
  paused: 'paused',
  noLoop: 'no-loop',
  includeAudio: 'include-audio',
  respectReducedMotion: 'respect-reduced-motion',
  respectSaveData: 'respect-save-data',
  hideErrorMessage: 'hide-error-message',
  maxLoopMemory: 'max-loop-memory',
  customDomain: 'custom-domain',
  debug: 'debug',
  engine: 'engine',
} as const satisfies Record<keyof BackgroundPlayerProps, string>;

/**
 * Turns props into the attributes to render on the tag. Booleans become present (`''`) or absent, numbers become
 * strings, and absent props stay absent. Keys that aren't element props (`class`, `style`, `id`, children…) pass
 * through unchanged.
 */
export const toAttributes = (props: Record<string, unknown>): Record<string, unknown> => {
  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    const attribute = (PROP_ATTRIBUTES as Record<string, string>)[key];
    if (attribute === undefined) attributes[key] = value;
    else if (value === true) attributes[attribute] = '';
    else if (value !== false && value !== undefined && value !== null) attributes[attribute] = String(value);
  }
  return attributes;
};
