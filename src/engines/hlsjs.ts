import type Hls from 'hls.js';
import type { ErrorData, HlsConfig } from 'hls.js';
import { bufferedAhead, isFullyBuffered } from '../buffer.js';
import { getBandwidthEstimate, setBandwidthEstimate } from '../coordinator.js';
import { streamUrl } from '../mux.js';
import { loopMegabytes, pickCapIndex, requiredWidth, type Rendition } from '../sizing.js';
import {
  PRELOAD_SECONDS,
  QUICK_START_HEADROOM,
  retryDelay,
  servedDpr,
  STALL_BUFFER_SECONDS,
  START_GAP_SECONDS,
  UNLIMITED_ESTIMATE,
  UPGRADE_HEADROOM,
} from './policy.js';
import type { Engine, EngineEvents, EngineOptions } from './types.js';

type HlsStatic = typeof Hls;

/** Back buffer for loops too large to keep whole. It matches Mux Player's default. */
const PARTIAL_BACK_BUFFER_SECONDS = 30;
/** How often a playing video is checked for a frozen playhead. */
const FROZEN_CHECK_MS = 1000;
/**
 * In Chromium, hls.js works around a browser bug by discarding everything buffered after a re-appended segment. Its
 * loop repair (re-fetching a lower-quality opening segment after an upgrade) re-appends exactly that way, so there
 * it would cost a second download of the whole loop. Chromium keeps the mixed-quality loop instead.
 */
const isChromium = (): boolean => /Chrome\/\d+/.test(globalThis.navigator?.userAgent ?? '');
const MAX_MEDIA_RECOVERIES = 2;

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
  const url = streamUrl(source, options.maxTier);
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
    // hls.js retries a failed segment six times over half a minute before it reports the failure. One quick retry
    // is enough here: `retryDelay` then decides, the same way for every engine, and a fallback isn't kept waiting.
    fragLoadPolicy: { default: { ...HlsClass.DefaultConfig.fragLoadPolicy.default, errorRetry: { maxNumRetry: 1, retryDelayMs: 1000, maxRetryDelayMs: 1000 } } },
  };
  // Without these controllers, hls.js ignores alternate audio renditions (fMP4 streams) and buffers video only.
  // Muxed audio inside MPEG-TS segments still downloads: it can't be separated.
  if (!options.isAudioIncluded) Object.assign(config, { audioStreamController: undefined, audioTrackController: undefined });
  const knownBandwidth = getBandwidthEstimate();
  if (knownBandwidth !== null) config.abrEwmaDefaultEstimate = knownBandwidth;
  if (isChromium()) config.loopBackBufferFlush = false;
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

  const fail = (reason: string): void => {
    if (isDestroyed) return;
    events.onFatal(`hls.js: ${reason}`);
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
    // Only a failed or timed-out request may succeed on a retry; a playlist that can't be parsed won't.
    const isLoadFailure = data.type === HlsClass.ErrorTypes.NETWORK_ERROR && /Load(Error|TimeOut)$/.test(data.details);
    const status = data.response?.code ?? 0;
    const delay = isLoadFailure ? retryDelay(status, networkRetries, segments > 0) : null;
    if (delay !== null) {
      networkRetries += 1;
      events.log(`network error, retrying in ${delay} ms`, data.details, status);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(retry, delay);
      return;
    }
    fail(status ? `${data.details} (HTTP ${status})` : data.details);
  };

  /** hls.js gave up on a request and stopped loading: start it again. */
  const retry = (): void => {
    retryTimer = undefined;
    // Before the playlist has loaded, startLoad() would not request it again.
    if (isManifestReady) hls.startLoad(video.currentTime || -1);
    else hls.loadSource(url);
  };

  /** The browser says the connection is back: don't wait for the timer, and start counting retries afresh. */
  const onOnline = (): void => {
    if (retryTimer === undefined) return;
    clearTimeout(retryTimer);
    networkRetries = 0;
    retry();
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
  globalThis.addEventListener('online', onOnline);
  hls.attachMedia(video);
  // The playlist keeps every rendition up to the user's limit; the element's size then narrows it on the client,
  // where it can change when the element resizes.
  hls.loadSource(url);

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
      globalThis.removeEventListener('online', onOnline);
      hls.destroy();
    },
  };
};

