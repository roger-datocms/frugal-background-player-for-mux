import Hls, { type ErrorData, type HlsConfig } from 'hls.js';
import { bufferedAhead, isFullyBuffered } from '../buffer.js';
import { getBandwidthEstimate, setBandwidthEstimate } from '../coordinator.js';
import { streamUrl } from '../mux.js';
import { loopMegabytes, pickCapIndex, requiredWidth, type Rendition } from '../sizing.js';
import {
  CACHED_FIRST_BYTE_MS,
  PRELOAD_SECONDS,
  PROVEN_SAMPLES,
  QUICK_START_HEADROOM,
  retryDelay,
  servedDpr,
  STALL_BUFFER_SECONDS,
  START_GAP_SECONDS,
  UNLIMITED_ESTIMATE,
} from './policy.js';
import { affordableLevel, nextForwardFlush, planRepair, type BufferedSegment } from './repair.js';
import type { Engine, EngineEvents, EngineOptions } from './types.js';

/** Back buffer for loops too large to keep whole. It matches Mux Player's default. */
const PARTIAL_BACK_BUFFER_SECONDS = 30;
/** How often a playing video is checked for a frozen playhead. */
const FROZEN_CHECK_MS = 1000;
const MAX_MEDIA_RECOVERIES = 2;
const isChromium = (): boolean => /Chrome\/\d+/.test(globalThis.navigator?.userAgent ?? '');
/** A segment due to play within this many seconds is not repaired: its replacement could arrive too late. */
const REPAIR_LEAD_SECONDS = 1;
/** Flushes stop this far inside a segment, so the browser can't take the next segment's first frames with it. */
const FLUSH_INSET_SECONDS = 0.05;

/**
 * Downloads a segment into the browser's HTTP cache, with XHR as hls.js does: WebKit never answers a later request
 * from a copy `fetch()` stored.
 */
const prefetch = (url: string, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('GET', url);
    request.responseType = 'arraybuffer';
    request.onload = () => (request.status < 400 ? resolve() : reject(new Error(`HTTP ${request.status}`)));
    request.onerror = () => reject(new Error('network error'));
    request.onabort = () => reject(new Error('aborted'));
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.send();
  });

/**
 * True when a segment came from the browser's cache rather than the network. Resource Timing tells where the server
 * allows it (same origin, or `Timing-Allow-Origin`, which also fills in `responseStart`). Mux doesn't allow it, and
 * Firefox then reports a transfer size of 0 for every download, so there an almost instant first byte tells.
 */
const isFromCache = (url: string, firstByteMs: number): boolean => {
  const entry = globalThis.performance?.getEntriesByName(url).at(-1) as PerformanceResourceTiming | undefined;
  if (entry && entry.responseStart > 0) return entry.transferSize === 0;
  return firstByteMs < CACHED_FIRST_BYTE_MS;
};

/**
 * Plays through hls.js, which gives control over what gets downloaded:
 * - before playback, only the first segment
 * - during playback, only `bufferSeconds` ahead
 * - never a rendition larger than the element needs
 * - a loop is kept whole in memory, and the loader stops once it is complete
 * - during a kept loop's first pass, quality follows the connection; then the segments below what the connection
 *   proved it sustains are fetched again, once, so the loop converges to one rendition
 *   (docs/adr/2026-11-25-a-kept-loop-converges-once-to-the-best-proven-quality.md)
 */
export const createHlsEngine = (options: EngineOptions, events: EngineEvents): Engine => {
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
    fragLoadPolicy: { default: { ...Hls.DefaultConfig.fragLoadPolicy.default, errorRetry: { maxNumRetry: 1, retryDelayMs: 1000, maxRetryDelayMs: 1000 } } },
  };
  // Without these controllers, hls.js ignores alternate audio renditions (fMP4 streams) and buffers video only.
  // Muxed audio inside MPEG-TS segments still downloads: it can't be separated.
  if (!options.isAudioIncluded) Object.assign(config, { audioStreamController: undefined, audioTrackController: undefined });
  const knownBandwidth = getBandwidthEstimate();
  if (knownBandwidth !== null) config.abrEwmaDefaultEstimate = knownBandwidth;
  // hls.js's own loop repair re-fetches everything behind any up-switch, as often as one happens. The engine repairs
  // once, and only what is below the proven quality.
  config.loopBackBufferFlush = false;
  const hls = new Hls(config);

  let isManifestReady = false;
  let wantsLoad = false;
  let hasStartedLoad = false;
  let isLoaderStopped = false;
  /** hls.js has appended the last segment. Without this, a tail shorter than the gap tolerance could be skipped. */
  let hasReachedEnd = false;
  /** Each buffered segment's level and media time span, by sequence number. */
  const bufferedSegments = new Map<number, BufferedSegment>();
  /** Download rates (bits per second) of the latest segments that came from the network, newest last. */
  const rates: number[] = [];
  let isEstimateFresh = false;
  /** Segments in the playlist; the repair is planned only once every one of them has been buffered. */
  let segmentCount = 0;
  let keepsLoop = false;
  let hasPreloaded = false;
  let isPlaying = false;
  /** Highest level the element's size justifies. */
  let sizeCap = 0;
  let hasChosenLevel = false;
  /** Level a blind preload should start over at, once its first segment is in; or null. */
  let pendingRestartLevel: number | null = null;
  /** Level a restarted preload is re-fetching the first segment at, or null. */
  let restartLevel: number | null = null;
  /** The loop's one repair: not yet planned, under way, or over (done, unneeded, or given up). */
  let repairState: 'waiting' | 'running' | 'done' = 'waiting';
  let repairLevel = -1;
  /** Segments to fetch again at `repairLevel`, by sequence number. Prefetched ones are in the browser's cache. */
  const toRepair = new Map<number, { url: string; isPrefetched: boolean; isFlushed: boolean }>();
  /** Chromium: start of the buffer still to drop for the repair, or null. */
  let forwardFrom: number | null = null;
  /** Segment URLs this player already downloaded or prefetched: a repeat request is answered by the browser's cache. */
  const fetchedUrls = new Set<string>();
  const prefetches = new AbortController();
  let repairTimer: ReturnType<typeof setTimeout> | undefined;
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
    sizeCap = pickCapIndex(renditions(), requiredWidth(options.box(), aspect, servedDpr()), options.maxTier);
    hls.autoLevelCapping = sizeCap;
  };

  const bitrates = (): number[] => hls.levels.map(({ bitrate }) => bitrate);

  /**
   * The start level on a connection of known speed. -1 lets hls.js take the best rendition the connection
   * sustains. With a visitor waiting on a slow connection, a rendition must also download well ahead of real time.
   */
  const startLevelFor = (bandwidth: number): number => {
    if (!options.isUrgent() || bandwidth >= UNLIMITED_ESTIMATE) return -1;
    return hls.levels.reduce((best, level, index) => (index <= sizeCap && level.bitrate <= bandwidth * QUICK_START_HEADROOM ? index : best), 0);
  };

  /**
   * After a blind start (no estimate), judges the first segment's download: when the connection allows a better
   * level, a preload that nothing has played yet starts over there, which costs one segment instead of a repair.
   *
   * @param firstLevel - Level of the first downloaded segment
   * @param rate - Bits per second that segment arrived at, or null when it came from the browser's cache
   */
  const chooseLoopLevel = (firstLevel: number, rate: number | null): void => {
    hasChosenLevel = true;
    if (!keepsLoop || knownBandwidth !== null || rate === null) return;
    // hls.js updates its own estimate only after this point, so judge from the segment's own download.
    const affordable = affordableLevel(bitrates(), rate, sizeCap);
    if (affordable > firstLevel) pendingRestartLevel = affordable;
  };

  /**
   * When a blind first segment turned out lower than the connection allows and nothing has played yet, starts the
   * preload over at the better level, so the whole loop is in one rendition.
   *
   * @returns True when the restart began
   */
  const restartPreloadAtCeiling = (): boolean => {
    const level = pendingRestartLevel;
    pendingRestartLevel = null;
    if (level === null || isPlaying || !video.paused || video.played.length) return false;
    events.log(`connection allows level ${level}; restarting the preload there`);
    restartLevel = level;
    bufferedSegments.clear();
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
   * Once the first pass is in: plans the loop's one repair. Each segment to repair is downloaded into the browser's
   * cache first, then dropped from the buffer, so hls.js fills the hole from the cache in milliseconds. A loop
   * whose segments all came from the cache proves nothing about the connection, and is free: no repair.
   */
  const startRepair = (): void => {
    repairState = 'done';
    if (!rates.length) return;
    const levels = hls.levels.map(({ bitrate, details }) => ({ bitrate, isLoaded: Boolean(details) }));
    const plan = planRepair(bufferedSegments, levels, Math.min(...rates), sizeCap, isChromium());
    if (!plan) return;
    if (plan.target < plan.wanted) events.log(`level ${plan.wanted} isn't loaded; repairing up to level ${plan.target}`);
    const details = hls.levels[plan.target]!.details!;
    for (const sn of plan.sns) {
      const fragment = details.fragments[sn - details.startSN];
      if (fragment) toRepair.set(sn, { url: fragment.url, isPrefetched: false, isFlushed: false });
    }
    if (!toRepair.size) return;
    repairState = 'running';
    repairLevel = plan.target;
    if (isChromium()) forwardFrom = Math.min(...[...toRepair.keys()].map((sn) => bufferedSegments.get(sn)!.start));
    events.log(`repairing ${toRepair.size} segment(s) of the loop at level ${plan.target}`);
    // Whatever hls.js loads from now on, refills included, comes at the target level.
    hls.loadLevel = plan.target;
    // A repair that can't finish (a segment never comes back) must not keep the loader running for good.
    repairTimer = setTimeout(() => endRepair('repair took too long, given up'), (video.duration * 2 + 30) * 1000);
    void prefetchRepairs();
  };

  const prefetchRepairs = async (): Promise<void> => {
    for (const item of toRepair.values()) {
      try {
        await prefetch(item.url, prefetches.signal);
      } catch (error) {
        if (!isDestroyed) endRepair(`prefetch failed (${error instanceof Error ? error.message : String(error)}), repair given up`);
        return;
      }
      if (repairState !== 'running') return;
      item.isPrefetched = true;
      fetchedUrls.add(item.url);
      flushDueRepairs();
    }
  };

  /** Drops prefetched segments from the buffer, except the one playing or about to. hls.js then loads them again. */
  const flushDueRepairs = (): void => {
    if (repairState !== 'running') return;
    const time = video.currentTime;
    if (isChromium()) {
      // Everything from `forwardFrom` on is dropped, so every segment there must be in the cache first.
      if (forwardFrom === null || [...toRepair.values()].some(({ isPrefetched }) => !isPrefetched)) return;
      const flush = nextForwardFlush(forwardFrom, time, [...bufferedSegments.values()], REPAIR_LEAD_SECONDS);
      if (!flush) return;
      for (const [sn, item] of toRepair) {
        const start = bufferedSegments.get(sn)?.start ?? -1;
        if (start >= flush.start && start < flush.end) item.isFlushed = true;
      }
      forwardFrom = flush.end === Number.POSITIVE_INFINITY ? null : flush.end;
      hls.trigger(Hls.Events.BUFFER_FLUSHING, { startOffset: flush.start, endOffset: flush.end, type: null });
      return;
    }
    const loopStart = Math.min(...[...bufferedSegments.values()].map(({ start }) => start));
    for (const [sn, item] of toRepair) {
      const segment = bufferedSegments.get(sn);
      if (!item.isPrefetched || item.isFlushed || !segment) continue;
      // hls.js refills only ahead of the playhead: a hole behind it waits for the wrap, where WebKit stalls on the
      // refill. So drop a segment while it is still ahead; the first one, never ahead, once the playhead is past it.
      const isAhead = time < segment.start - REPAIR_LEAD_SECONDS;
      const isFirstAndPast = segment.start === loopStart && time >= segment.end;
      if (!isAhead && !isFirstAndPast) continue;
      item.isFlushed = true;
      hls.trigger(Hls.Events.BUFFER_FLUSHING, { startOffset: segment.start + FLUSH_INSET_SECONDS, endOffset: segment.end - FLUSH_INSET_SECONDS, type: null });
    }
  };

  const endRepair = (reason: string): void => {
    if (repairState !== 'running') return;
    repairState = 'done';
    clearTimeout(repairTimer);
    events.log(reason);
    stopLoaderWhenComplete();
  };

  /**
   * A looping video that is complete in memory needs no loader: stopping it guarantees zero further requests. The
   * first time the loop is complete, its one repair runs first.
   */
  const stopLoaderWhenComplete = (): void => {
    if (!keepsLoop || isLoaderStopped || !hasReachedEnd || !isFullyBuffered(video.buffered, video.duration)) return;
    // hls.js can report the end of the stream before the last segment's own event.
    if (repairState === 'waiting' && bufferedSegments.size < segmentCount) return;
    if (repairState === 'waiting') startRepair();
    if (repairState === 'running') return;
    isLoaderStopped = true;
    hls.stopLoad();
    // Back to automatic quality, for a restart after an eviction.
    if (!hls.autoLevelEnabled) hls.loadLevel = -1;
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
    // Firefox can wrap to just before a stream's first frame and wait there until hls.js's stall nudge, 2 s later.
    const start = video.buffered.length ? video.buffered.start(0) : 0;
    if (start > video.currentTime && start - video.currentTime <= START_GAP_SECONDS) {
      video.currentTime = start;
      return;
    }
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
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < MAX_MEDIA_RECOVERIES) {
      mediaRecoveries += 1;
      events.log('media error, recovering', data.details);
      hls.recoverMediaError();
      return;
    }
    // Only a failed or timed-out request may succeed on a retry; a playlist that can't be parsed won't.
    const isLoadFailure = data.type === Hls.ErrorTypes.NETWORK_ERROR && /Load(Error|TimeOut)$/.test(data.details);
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

  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    applyCap();
    // With a bandwidth estimate, let hls.js pick the start level from it. Without one, start at the playlist's
    // first rendition (Mux puts a middle one first), limited by the element's size.
    hls.startLevel = knownBandwidth !== null ? startLevelFor(knownBandwidth) : Math.min(hls.firstLevel, sizeCap);
    isManifestReady = true;
    startLoadIfReady();
  });

  hls.on(Hls.Events.LEVEL_LOADED, (_, data) => {
    const capBitrate = hls.levels[sizeCap]?.bitrate ?? hls.levels[hls.levels.length - 1]?.bitrate ?? 0;
    // A live stream has no end to loop from; keeping its back buffer would grow without bound.
    keepsLoop = options.isLooping && !data.details.live && loopMegabytes(data.details.totalduration, capBitrate) <= options.maxLoopMegabytes;
    hls.config.backBufferLength = keepsLoop ? Infinity : PARTIAL_BACK_BUFFER_SECONDS;
    segmentCount = data.details.fragments.length;
  });

  hls.on(Hls.Events.FRAG_LOADED, (_, data) => {
    if (data.frag.type !== 'main' || data.frag.sn === 'initSegment') return;
    segments += 1;
    bytes += data.frag.stats.total;
    const { loading, total } = data.frag.stats;
    // A repeat request, or any during the repair, is answered by the cache; it says nothing about the connection.
    const isCached = fetchedUrls.has(data.frag.url) || repairState === 'running' || isFromCache(data.frag.url, loading.first - loading.start);
    fetchedUrls.add(data.frag.url);
    const rate = isCached ? null : (total * 8 * 1000) / Math.max(1, loading.end - loading.start);
    if (rate !== null) {
      rates.push(rate);
      if (rates.length > PROVEN_SAMPLES) rates.shift();
      isEstimateFresh = true;
    }
    if (!hasChosenLevel) chooseLoopLevel(data.frag.level, rate);
  });

  hls.on(Hls.Events.FRAG_BUFFERED, (_, data) => {
    if (data.frag.type !== 'main' || data.frag.sn === 'initSegment') return;
    networkRetries = 0;
    const { sn, level, start, duration, startPTS, endPTS } = data.frag;
    bufferedSegments.set(sn, { level, start: startPTS ?? start, end: endPTS ?? start + duration });
    // Only network downloads say something about the connection; a cached segment would inflate the estimate.
    if (isEstimateFresh) setBandwidthEstimate(Math.min(...rates));
    isEstimateFresh = false;
    if (toRepair.get(sn)?.isFlushed && level === repairLevel) {
      toRepair.delete(sn);
      if (!toRepair.size) endRepair('loop repaired');
    }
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

  hls.on(Hls.Events.BUFFER_EOS, () => {
    hasReachedEnd = true;
    stopLoaderWhenComplete();
  });
  hls.on(Hls.Events.BUFFER_FLUSHING, (_, data) => events.log(`hls.js flushes ${data.type ?? 'all'} buffer from ${data.startOffset} to ${data.endOffset}`));
  // A flush can land after the loader stopped (hls.js's own Chromium workaround does): fill the hole before the
  // playhead reaches it, rather than after a stall.
  hls.on(Hls.Events.BUFFER_FLUSHED, () => {
    if (!isLoaderStopped || isFullyBuffered(video.buffered, video.duration)) return;
    isLoaderStopped = false;
    events.log('part of the loop was flushed, loader restarted');
    hls.startLoad(video.currentTime);
  });
  hls.on(Hls.Events.ERROR, onError);
  video.addEventListener('waiting', onWaiting);
  video.addEventListener('timeupdate', flushDueRepairs);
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
      clearTimeout(repairTimer);
      prefetches.abort();
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('timeupdate', flushDueRepairs);
      globalThis.removeEventListener('online', onOnline);
      hls.destroy();
    },
  };
};

