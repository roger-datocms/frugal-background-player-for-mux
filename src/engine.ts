import type Hls from 'hls.js';
import type { ErrorData, HlsConfig } from 'hls.js';
import { bufferedAhead, isFullyBuffered } from './buffer.js';
import { getBandwidthEstimate, setBandwidthEstimate } from './coordinator.js';
import { streamUrl, tierForSize, type Source } from './mux.js';
import { loopMegabytes, parsePlaylistRenditions, pickCapIndex, requiredWidth, type Rendition } from './sizing.js';

type HlsStatic = typeof Hls;

/** Buffer target before playback: any value below one segment loads exactly the first segment. */
const PRELOAD_SECONDS = 2;
/** Back buffer for loops too large to keep whole. It matches Mux Player's default. */
const PARTIAL_BACK_BUFFER_SECONDS = 30;
/** Device pixel ratios above this add bytes that nobody sees in a background video. */
export const MAX_DPR = 2;
/** Delays before retrying after hls.js gives up on the network. */
const NETWORK_RETRY_DELAYS_MS = [2000, 6000];
const MAX_MEDIA_RECOVERIES = 2;

export type EngineOptions = {
  source: Source;
  video: HTMLVideoElement;
  /** Rendered size of the element in CSS pixels. */
  box: () => { width: number; height: number };
  bufferSeconds: number;
  maxTier: number | null;
  maxLoopMegabytes: number;
  isLooping: boolean;
  /** Skip hls.js and let the browser play HLS itself. */
  isNativeForced: boolean;
};

export type EngineEvents = {
  /** The first segment is buffered. */
  onPreloaded: () => void;
  /**
   * Playback can't continue.
   *
   * @param canFallBackToNative - The failure is one the browser's own HLS player may not share
   */
  onFatal: (reason: string, canFallBackToNative: boolean) => void;
  log: (...args: unknown[]) => void;
};

export type EngineStats = {
  /** `hls.js`, or `native` when the browser plays HLS itself. */
  engine: 'hls.js' | 'native';
  /** Seconds buffered ahead of the playhead. */
  bufferedAhead: number;
  /** Media segments downloaded so far (hls.js only). */
  segments: number;
  /** Bytes of media segments downloaded so far (hls.js only). */
  bytes: number;
  /** Height of the rendition being loaded, and of the highest one allowed for the element's size. */
  height: number | null;
  capHeight: number | null;
  /** True when the whole loop is in memory and the loader is off. */
  isFullyBuffered: boolean;
  /** True when the loop is small enough to be kept whole in memory. */
  keepsLoop: boolean;
};

export type Engine = {
  /** Starts loading up to the first segment. */
  preload: () => void;
  /** Switches between the preload buffer and the playback buffer. Playback itself is the caller's job. */
  setPlaying: (isPlaying: boolean) => void;
  /** Re-evaluates the best rendition after the element changed size. */
  resize: () => void;
  stats: () => EngineStats;
  destroy: () => void;
};

/** Device pixel ratio to serve. */
const servedDpr = (): number => Math.min(globalThis.devicePixelRatio || 1, MAX_DPR);

/** True when the browser can play HLS without hls.js (Safari, and Chrome on some platforms). */
export const canPlayNativeHls = (video: HTMLVideoElement): boolean => video.canPlayType('application/vnd.apple.mpegurl') !== '';

/** Loads hls.js on first use, so pages pay for it only when a video comes near. */
export const loadHls = async (): Promise<HlsStatic | null> => {
  try {
    return (await import('hls.js')).default;
  } catch {
    return null;
  }
};

/**
 * Plays through hls.js, which gives control over what gets downloaded:
 * - before playback, only the first segment
 * - during playback, only `bufferSeconds` ahead
 * - never a rendition larger than the element needs
 * - a loop is kept whole in memory, and the loader stops once it is complete
 */
export const createHlsEngine = (HlsClass: HlsStatic, options: EngineOptions, events: EngineEvents): Engine => {
  const { video, source } = options;
  const config: Partial<HlsConfig> = {
    autoStartLoad: false,
    maxBufferLength: PRELOAD_SECONDS,
    maxMaxBufferLength: options.bufferSeconds,
    // hls.js buffers max(maxBufferLength, 8 × maxBufferSize ÷ bitrate) seconds. Its 60 MB default covers whole
    // short videos, so switch the byte rule off and let the seconds decide.
    maxBufferSize: 0,
    backBufferLength: Infinity,
  };
  const knownBandwidth = getBandwidthEstimate();
  if (knownBandwidth !== null) config.abrEwmaDefaultEstimate = knownBandwidth;
  const hls = new HlsClass(config);

  let isManifestReady = false;
  let wantsLoad = false;
  let hasStartedLoad = false;
  let isLoaderStopped = false;
  let keepsLoop = false;
  let hasPreloaded = false;
  let isDestroyed = false;
  let segments = 0;
  let bytes = 0;
  let networkRetries = 0;
  let mediaRecoveries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const renditions = (): Rendition[] => hls.levels.map(({ width, height, bitrate }) => ({ width, height, bitrate }));

  /** Limits automatic quality selection to the smallest rendition that fills the element. */
  const applyCap = (): void => {
    const first = hls.levels[0];
    if (!first) return;
    const aspect = first.width && first.height ? first.width / first.height : 16 / 9;
    hls.autoLevelCapping = pickCapIndex(renditions(), requiredWidth(options.box(), aspect, servedDpr()), options.maxTier);
  };

  const startLoadIfReady = (): void => {
    if (!isManifestReady || !wantsLoad || hasStartedLoad || isDestroyed) return;
    hasStartedLoad = true;
    hls.startLoad(-1);
  };

  /** A looping video that is complete in memory needs no loader: stopping it guarantees zero further requests. */
  const stopLoaderWhenComplete = (): void => {
    if (!keepsLoop || isLoaderStopped || !isFullyBuffered(video.buffered, video.duration)) return;
    isLoaderStopped = true;
    hls.stopLoad();
    events.log('loop fully buffered, loader stopped');
  };

  /** The browser may evict buffered media under memory pressure; playback then stalls until the loader is back. */
  const onWaiting = (): void => {
    if (!isLoaderStopped) return;
    isLoaderStopped = false;
    events.log('buffer evicted by the browser, loader restarted');
    hls.startLoad(video.currentTime);
  };

  const fail = (reason: string, canFallBackToNative: boolean): void => {
    if (isDestroyed) return;
    events.onFatal(reason, canFallBackToNative);
  };

  const onError = (_: unknown, data: ErrorData): void => {
    if (!data.fatal) {
      events.log('recovered error', data.details);
      return;
    }
    if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && mediaRecoveries < MAX_MEDIA_RECOVERIES) {
      mediaRecoveries += 1;
      events.log('media error, recovering', data.details);
      hls.recoverMediaError();
      return;
    }
    const retryDelay = NETWORK_RETRY_DELAYS_MS[networkRetries];
    // A playlist that can't be loaded (wrong ID, deleted asset) won't appear by retrying; segments may.
    const isPlaylistError = data.details === HlsClass.ErrorDetails.MANIFEST_LOAD_ERROR || data.details === HlsClass.ErrorDetails.MANIFEST_PARSING_ERROR;
    if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR && !isPlaylistError && retryDelay !== undefined) {
      networkRetries += 1;
      events.log(`network error, retrying in ${retryDelay} ms`, data.details);
      retryTimer = setTimeout(() => hls.startLoad(video.currentTime || -1), retryDelay);
      return;
    }
    fail(data.details, data.type !== HlsClass.ErrorTypes.NETWORK_ERROR);
  };

  hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
    applyCap();
    // With a bandwidth measurement from an earlier player, let hls.js pick the start level from it. Without one,
    // start at the playlist's first rendition (Mux puts a middle one first), limited by the element's size.
    hls.startLevel = knownBandwidth !== null ? -1 : Math.min(hls.firstLevel, hls.autoLevelCapping);
    isManifestReady = true;
    startLoadIfReady();
  });

  hls.on(HlsClass.Events.LEVEL_LOADED, (_, data) => {
    const capBitrate = hls.levels[hls.autoLevelCapping]?.bitrate ?? hls.levels[hls.levels.length - 1]?.bitrate ?? 0;
    keepsLoop = options.isLooping && loopMegabytes(data.details.totalduration, capBitrate) <= options.maxLoopMegabytes;
    hls.config.backBufferLength = keepsLoop ? Infinity : PARTIAL_BACK_BUFFER_SECONDS;
  });

  hls.on(HlsClass.Events.FRAG_BUFFERED, (_, data) => {
    if (data.frag.type !== 'main' || data.frag.sn === 'initSegment') return;
    segments += 1;
    bytes += data.stats.total;
    networkRetries = 0;
    setBandwidthEstimate(hls.bandwidthEstimate);
    if (!hasPreloaded) {
      hasPreloaded = true;
      events.onPreloaded();
    }
    stopLoaderWhenComplete();
  });

  hls.on(HlsClass.Events.ERROR, onError);
  video.addEventListener('waiting', onWaiting);
  hls.attachMedia(video);
  // The playlist keeps every rendition up to the user's limit; the element's size then narrows it on the client,
  // where it can change when the element resizes.
  hls.loadSource(streamUrl(source, options.maxTier));

  return {
    preload: () => {
      wantsLoad = true;
      startLoadIfReady();
    },
    setPlaying: (isPlaying) => {
      hls.config.maxBufferLength = isPlaying ? options.bufferSeconds : PRELOAD_SECONDS;
      if (isPlaying) {
        wantsLoad = true;
        startLoadIfReady();
      }
    },
    resize: applyCap,
    stats: () => ({
      engine: 'hls.js',
      bufferedAhead: bufferedAhead(video.buffered, video.currentTime),
      segments,
      bytes,
      height: hls.levels[hls.loadLevel]?.height ?? null,
      capHeight: hls.levels[hls.autoLevelCapping]?.height ?? null,
      isFullyBuffered: isLoaderStopped,
      keepsLoop,
    }),
    destroy: () => {
      isDestroyed = true;
      clearTimeout(retryTimer);
      video.removeEventListener('waiting', onWaiting);
      hls.destroy();
    },
  };
};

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
    if (!isDestroyed) events.onFatal(`native: ${video.error?.message || `code ${video.error?.code ?? 'unknown'}`}`, false);
  };
  const setSourceIfReady = (): void => {
    if (!wantsSource || url === null || isDestroyed || video.src) return;
    video.src = url;
  };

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
