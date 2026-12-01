import { bufferedAhead } from '../buffer.js';
import { streamUrl, tierForSize } from '../mux.js';
import { parsePlaylistRenditions, pickCapIndex, requiredWidth } from '../sizing.js';
import { servedDpr } from './policy.js';
import type { Engine, EngineEvents, EngineOptions } from './types.js';

/** True when the browser can play HLS without hls.js (Safari, and Chrome on some platforms). */
export const canPlayNativeHls = (video: HTMLVideoElement): boolean => video.canPlayType('application/vnd.apple.mpegurl') !== '';

/**
 * Asks Mux for the playlist and returns the lowest resolution limit that still fills the element. The browser's own
 * HLS player ignores the element's size, so this limit is the only way to keep it from loading oversized renditions.
 */
const nativeMaxTier = async (options: EngineOptions): Promise<number | null> => {
  if (options.source.kind !== 'mux') return null;
  try {
    const response = await fetch(streamUrl(options.source, options.maxTier));
    const renditions = parsePlaylistRenditions(await response.text());
    const first = renditions[0];
    if (!response.ok || !first?.width) return options.maxTier;
    const cap = renditions[pickCapIndex(renditions, requiredWidth(options.box(), first.width / first.height, servedDpr()), options.maxTier)];
    return cap ? tierForSize(cap.width, cap.height) : options.maxTier;
  } catch {
    return options.maxTier;
  }
};

/**
 * Plays through the browser's own HLS player, for browsers where hls.js can't run (iPhones before iOS 17.1). The
 * browser decides how much to buffer there. What stays under control: when the video loads, at which resolution, and
 * that it stops when the element is far away.
 */
export const createNativeEngine = (options: EngineOptions, events: EngineEvents): Engine => {
  const { video } = options;
  let url: string | null = null;
  let wantsSource = false;
  let isDestroyed = false;

  const onLoadedData = (): void => events.onPreloaded();
  const onError = (): void => {
    if (!isDestroyed) events.onFatal(`native: ${video.error?.message || `code ${video.error?.code ?? 'unknown'}`}`);
  };
  const setSourceIfReady = (): void => {
    if (!wantsSource || url === null || isDestroyed || video.src) return;
    video.src = url;
  };

  // Anything more, and Safari downloads the whole video for players nobody scrolls to.
  // Why: docs/adr/2026-12-01-native-hls-preloads-metadata-only.md
  video.preload = 'metadata';
  video.addEventListener('loadeddata', onLoadedData);
  video.addEventListener('error', onError);
  void nativeMaxTier(options).then((tier) => {
    url = streamUrl(options.source, tier);
    setSourceIfReady();
  });

  return {
    preload: () => {
      wantsSource = true;
      setSourceIfReady();
      // The browser decides what, if anything, it preloads; don't keep other players waiting on it. Deferred: the
      // preload queue can call preload() before the caller holds the function that gives the slot back.
      queueMicrotask(events.onPreloaded);
    },
    setPlaying: (isPlaying) => {
      if (!isPlaying) return;
      wantsSource = true;
      setSourceIfReady();
    },
    resize: () => {},
    stats: () => ({
      engine: 'native',
      bufferedAhead: bufferedAhead(video.buffered, video.currentTime),
      segments: 0,
      bytes: 0,
      height: video.videoHeight || null,
      capHeight: null,
      isFullyBuffered: false,
      keepsLoop: false,
      initialEstimate: null,
    }),
    destroy: () => {
      isDestroyed = true;
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('error', onError);
      // Emptying the source is what makes the browser drop its connection and buffer.
      video.removeAttribute('src');
      video.load();
    },
  };
};
