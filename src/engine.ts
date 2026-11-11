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
/** A stall only counts as a missing buffer when less than this is buffered ahead; seeks stall briefly too. */
const STALL_BUFFER_SECONDS = 0.5;
/** How often a playing video is checked for a frozen playhead. */
const FROZEN_CHECK_MS = 1000;
/** Largest gap between the playhead and the start of the buffer that a not-yet-played video skips. */
const START_GAP_SECONDS = 0.5;
/**
 * Share of the estimated bandwidth a rendition may use when a visitor is waiting for the first frame. At 0.4, a
 * 5-second segment arrives within 2 seconds. A loop keeps its first rendition, so this trades sharpness for a
 * quick start on slow connections.
 */
const QUICK_START_HEADROOM = 0.4;
/** Chromium reports at most 10 Mbit/s. An estimate at that ceiling only says "fast", so it sets no start limit. */
const UNLIMITED_ESTIMATE = 10_000_000;
/**
 * In Chromium, hls.js works around a browser bug by discarding everything buffered after a re-appended segment. Its
 * loop repair (re-fetching a lower-quality opening segment after an upgrade) re-appends exactly that way, so there
 * it would cost a second download of the whole loop. Chromium keeps the mixed-quality loop instead.
 */
const isChromium = (): boolean => /Chrome\/\d+/.test(globalThis.navigator?.userAgent ?? '');
/** A rendition is affordable when its bitrate fits in this share of the measured bandwidth (hls.js's own factor). */
const UPGRADE_HEADROOM = 0.7;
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
  /** A visitor is waiting for the first frame: the element is on screen. */
  isUrgent: () => boolean;
  maxLoopMegabytes: number;
  isLooping: boolean;
  /** Download a separate audio track. Off, hls.js loads video only; the video is muted anyway. */
  isAudioIncluded: boolean;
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
  /** Bits per second the player assumed before its first segment, or null when it started blind. */
  initialEstimate: number | null;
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

/**
 * Loads hls.js on first use, so pages pay for it only when a video comes near.
 *
 * @returns null when the script could not be loaded (offline, blocked); a later call tries again
 */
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
 * - a loop stays in one rendition, because every quality upgrade inside a kept loop costs a re-download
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
    // Never spend a segment on measuring bandwidth: the estimate comes for free from earlier players or the browser.
    testBandwidth: false,
  };
  // Without these controllers, hls.js ignores alternate audio renditions (fMP4 streams) and buffers video only.
  // Muxed audio inside MPEG-TS segments still downloads: it can't be separated.
  if (!options.isAudioIncluded) Object.assign(config, { audioStreamController: undefined, audioTrackController: undefined });
  const knownBandwidth = getBandwidthEstimate();
  if (knownBandwidth !== null) config.abrEwmaDefaultEstimate = knownBandwidth;
  // Not in hls.js before 1.7, where loops are never repaired and the option is ignored.
  if (isChromium()) (config as Partial<HlsConfig> & { loopBackBufferFlush?: boolean }).loopBackBufferFlush = false;
  const hls = new HlsClass(config);

  let isManifestReady = false;
  let wantsLoad = false;
  let hasStartedLoad = false;
  let isLoaderStopped = false;
  /** hls.js has appended the last segment. Without this, a tail shorter than the gap tolerance could be skipped. */
  let hasReachedEnd = false;
  /** Level each segment was last buffered at, by sequence number. */
  const levelOfSegment = new Map<number, number>();
  let keepsLoop = false;
  let hasPreloaded = false;
  let isPlaying = false;
  /** Highest level the element's size justifies. */
  let sizeCap = 0;
  /** Highest level this player may still switch up to; set once the first segment shows what the network allows. */
  let upgradeCeiling = Number.POSITIVE_INFINITY;
  let hasChosenLevel = false;
  let isRestartPending = false;
  /** Level a restarted preload is re-fetching the first segment at, or null. */
  let restartLevel: number | null = null;
  let isDestroyed = false;
  let segments = 0;
  let bytes = 0;
  let networkRetries = 0;
  let mediaRecoveries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let frozenTimer: ReturnType<typeof setInterval> | undefined;
  let lastCheckedTime = -1;

  const renditions = (): Rendition[] => hls.levels.map(({ width, height, bitrate }) => ({ width, height, bitrate }));

  /** Limits automatic quality selection to the smallest rendition that fills the element. */
  const applyCap = (): void => {
    const first = hls.levels[0];
    if (!first) return;
    const aspect = first.width && first.height ? first.width / first.height : 16 / 9;
    const previousSizeCap = sizeCap;
    sizeCap = pickCapIndex(renditions(), requiredWidth(options.box(), aspect, servedDpr()), options.maxTier);
    // An element that grew needs more pixels: allow the upgrade, at the price of re-fetching what is buffered.
    if (hasChosenLevel && sizeCap > previousSizeCap && sizeCap > upgradeCeiling) upgradeCeiling = sizeCap;
    hls.autoLevelCapping = Math.min(sizeCap, upgradeCeiling);
  };

  /**
   * The start level on a connection of known speed. -1 lets hls.js take the best rendition the connection
   * sustains. With a visitor waiting on a slow connection, a rendition must also download well ahead of real time.
   */
  const startLevelFor = (bandwidth: number): number => {
    if (!options.isUrgent() || bandwidth >= UNLIMITED_ESTIMATE) return -1;
    return hls.levels.reduce((best, level, index) => (index <= sizeCap && level.bitrate <= bandwidth * QUICK_START_HEADROOM ? index : best), 0);
  };

  /**
   * Settles the loop's rendition once the first segment has been downloaded and has measured the connection.
   * Runs before hls.js picks the second segment's level.
   *
   * - Started from an estimate: stay at or below the first segment's level.
   * - Started blind and the connection allows more: switch up for the remaining segments.
   *
   * @param firstLevel - Level of the first downloaded segment
   * @param measuredBandwidth - Bits per second that segment arrived at
   */
  const chooseLoopLevel = (firstLevel: number, measuredBandwidth: number): void => {
    hasChosenLevel = true;
    // A loop that isn't kept whole is re-fetched as it plays anyway, so quality may follow the connection freely.
    if (!keepsLoop) return;
    // hls.js updates its own estimate only after this point, so judge from the segment's own download.
    const affordable = hls.levels.reduce((best, level, index) => (index <= sizeCap && level.bitrate <= measuredBandwidth * UPGRADE_HEADROOM ? index : best), -1);
    upgradeCeiling = knownBandwidth === null ? Math.max(affordable, firstLevel) : firstLevel;
    hls.autoLevelCapping = Math.min(sizeCap, upgradeCeiling);
    isRestartPending = upgradeCeiling > firstLevel;
  };

  /**
   * When a blind first segment turned out lower than the connection allows and nothing has played yet, starts the
   * preload over at the better level, so the whole loop is in one rendition.
   *
   * @returns True when the restart began
   */
  const restartPreloadAtCeiling = (): boolean => {
    if (!isRestartPending) return false;
    isRestartPending = false;
    if (isPlaying || !video.paused || video.played.length) return false;
    events.log(`connection allows level ${upgradeCeiling}; restarting the preload there`);
    restartLevel = upgradeCeiling;
    levelOfSegment.clear();
    // Setting currentLevel drops the buffer and reloads at that level.
    hls.currentLevel = restartLevel;
    return true;
  };

  /**
   * After a restarted preload, moves the paused video to the start of the new buffer when that lies just ahead of
   * the playhead. Streams often start a few frames after zero. Browsers and hls.js bridge that gap when the video
   * first loads and while it plays, but not for a paused video whose buffer was replaced: it would never show a
   * first frame.
   */
  const skipStartGap = (): void => {
    if (!video.paused || video.played.length || !video.buffered.length) return;
    const start = video.buffered.start(0);
    if (start > video.currentTime && start - video.currentTime <= START_GAP_SECONDS) video.currentTime = start;
  };

  const startLoadIfReady = (): void => {
    if (!isManifestReady || !wantsLoad || hasStartedLoad || isDestroyed) return;
    hasStartedLoad = true;
    hls.startLoad(-1);
  };

  /**
   * True when hls.js may still want to re-fetch part of the loop: outside Chromium, it replaces a lower-quality
   * opening segment after an upgrade, which needs the loader. Chromium keeps the mixed loop (see isChromium).
   */
  const isRepairPending = (): boolean => !isChromium() && new Set(levelOfSegment.values()).size > 1;

  /** A looping video that is complete in memory needs no loader: stopping it guarantees zero further requests. */
  const stopLoaderWhenComplete = (): void => {
    if (!keepsLoop || isLoaderStopped || !hasReachedEnd || isRepairPending() || !isFullyBuffered(video.buffered, video.duration)) return;
    isLoaderStopped = true;
    hls.stopLoad();
    events.log('loop fully buffered, loader stopped');
  };

  /**
   * WebKit can freeze a video that hls.js seeks over the gap at the start of a stream before the first frame is
   * decoded (`bufferSeekOverHole` at readyState 1): it has the data, never advances, and hls.js's own nudge doesn't
   * help. Its readyState may stay at 1 or reach 4. Seeking to the same position again unfreezes it.
   */
  const unfreeze = (): void => {
    const time = video.currentTime;
    const isFrozen = time === lastCheckedTime && !video.paused && !video.seeking && !video.ended && video.readyState >= HTMLMediaElement.HAVE_METADATA;
    lastCheckedTime = time;
    if (!isFrozen || bufferedAhead(video.buffered, time) < STALL_BUFFER_SECONDS) return;
    events.log(`playhead frozen at ${time.toFixed(3)} with data ahead; seeking in place`);
    video.currentTime = time;
  };

  /** The browser may evict buffered media under memory pressure; playback then stalls until the loader is back. */
  const onWaiting = (): void => {
    if (!isLoaderStopped || bufferedAhead(video.buffered, video.currentTime) >= STALL_BUFFER_SECONDS) return;
    isLoaderStopped = false;
    events.log('part of the loop is no longer buffered, loader restarted');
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
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => hls.startLoad(video.currentTime || -1), retryDelay);
      return;
    }
    fail(data.details, data.type !== HlsClass.ErrorTypes.NETWORK_ERROR);
  };

  hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
    applyCap();
    // With a bandwidth estimate, let hls.js pick the start level from it. Without one, start at the playlist's
    // first rendition (Mux puts a middle one first), limited by the element's size.
    hls.startLevel = knownBandwidth !== null ? startLevelFor(knownBandwidth) : Math.min(hls.firstLevel, sizeCap);
    isManifestReady = true;
    startLoadIfReady();
  });

  hls.on(HlsClass.Events.LEVEL_LOADED, (_, data) => {
    const capBitrate = hls.levels[sizeCap]?.bitrate ?? hls.levels[hls.levels.length - 1]?.bitrate ?? 0;
    // A live stream has no end to loop from; keeping its back buffer would grow without bound.
    keepsLoop = options.isLooping && !data.details.live && loopMegabytes(data.details.totalduration, capBitrate) <= options.maxLoopMegabytes;
    hls.config.backBufferLength = keepsLoop ? Infinity : PARTIAL_BACK_BUFFER_SECONDS;
  });

  hls.on(HlsClass.Events.FRAG_LOADED, (_, data) => {
    if (data.frag.type !== 'main' || data.frag.sn === 'initSegment') return;
    segments += 1;
    bytes += data.frag.stats.total;
    if (!hasChosenLevel) {
      const { loading, total } = data.frag.stats;
      chooseLoopLevel(data.frag.level, (total * 8 * 1000) / Math.max(1, loading.end - loading.start));
    }
  });

  hls.on(HlsClass.Events.FRAG_BUFFERED, (_, data) => {
    if (data.frag.type !== 'main' || data.frag.sn === 'initSegment') return;
    networkRetries = 0;
    levelOfSegment.set(data.frag.sn, data.frag.level);
    setBandwidthEstimate(hls.bandwidthEstimate);
    if (restartLevel !== null) {
      // A segment of the old level was already on its way when the restart began; wait for the new one.
      if (data.frag.level !== restartLevel) return;
      // The restarted first segment is in: hand quality selection back to hls.js, below the ceiling.
      restartLevel = null;
      hls.loadLevel = -1;
      skipStartGap();
    } else if (restartPreloadAtCeiling()) {
      return;
    }
    if (!hasPreloaded) {
      hasPreloaded = true;
      events.onPreloaded();
    }
    stopLoaderWhenComplete();
  });

  hls.on(HlsClass.Events.BUFFER_EOS, () => {
    hasReachedEnd = true;
    stopLoaderWhenComplete();
  });
  hls.on(HlsClass.Events.BUFFER_FLUSHING, (_, data) => events.log(`hls.js flushes ${data.type ?? 'all'} buffer from ${data.startOffset} to ${data.endOffset}`));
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
    setPlaying: (shouldPlay) => {
      isPlaying = shouldPlay;
      hls.config.maxBufferLength = shouldPlay ? options.bufferSeconds : PRELOAD_SECONDS;
      clearInterval(frozenTimer);
      lastCheckedTime = -1;
      if (shouldPlay) frozenTimer = setInterval(unfreeze, FROZEN_CHECK_MS);
      if (shouldPlay) {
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
      capHeight: hls.levels[sizeCap]?.height ?? null,
      isFullyBuffered: isLoaderStopped,
      keepsLoop,
      initialEstimate: knownBandwidth,
    }),
    destroy: () => {
      isDestroyed = true;
      clearTimeout(retryTimer);
      clearInterval(frozenTimer);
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
