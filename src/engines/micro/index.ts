import { bufferedAhead, isFullyBuffered } from '../../buffer.js';
import { getBandwidthEstimate, setBandwidthEstimate } from '../../coordinator.js';
import { streamUrl } from '../../mux.js';
import { loopMegabytes, pickCapIndex, requiredWidth } from '../../sizing.js';
import {
  PRELOAD_SECONDS,
  QUICK_START_HEADROOM,
  retryDelay,
  servedDpr,
  STALL_BUFFER_SECONDS,
  START_GAP_SECONDS,
  UNLIMITED_ESTIMATE,
  UPGRADE_HEADROOM,
} from '../policy.js';
import type { Engine, EngineEvents, EngineOptions } from '../types.js';
import { readBaseDecodeTime, readTimescale } from './mp4.js';
import { parseMediaPlaylist, parseMultivariant, UnsupportedStreamError, type MediaPlaylist, type Variant } from './playlist.js';
import { remuxSegment, type ParameterSets, type Timeline } from './remux.js';

/**
 * The micro engine: a few kilobytes that play Mux's video-on-demand HLS without hls.js. It fetches the playlist,
 * picks a rendition, downloads segments by the same policy as the hls.js engine, and hands fragmented MP4 to Media
 * Source Extensions. MPEG-TS segments (Mux Plus, which DatoCMS uses) are remuxed on the fly, video only; fMP4
 * segments (Mux Basic and Premium) pass through untouched.
 *
 * It plays video-on-demand H.264 streams on its own, with no other engine behind it. What it doesn't support (live
 * streams, encryption, byte ranges, codecs other than H.264, a separate audio track) it reports as an error that the
 * element shows, so alpha testers see it.
 */

/** Back buffer for loops too large to keep whole. It matches the hls.js engine. */
const PARTIAL_BACK_BUFFER_SECONDS = 30;
/** How often a playing video is checked for a frozen playhead. */
const FROZEN_CHECK_MS = 1000;
/** Positions this close to a segment boundary count as inside the next segment. */
const EDGE_SECONDS = 0.05;
/** A stalled playhead with less than this left in its buffered range counts as standing before a hole. */
const HOLE_EDGE_SECONDS = 0.25;
/** Holes up to this size are jumped at once; larger ones once the segments around them are known to be in. */
const MAX_HOLE_SECONDS = 2;
/** How far inside the next range a skipped hole lands. */
const HOLE_PADDING_SECONDS = 0.05;
/** Seconds a playhead may stay frozen with data ahead before the engine gives up, so the next engine can take over. */
const FROZEN_LIMIT_CHECKS = 5;
/** A segment downloaded more often than this within the window means the loader runs in circles. */
const MAX_REPEATS = 2;
const REPEAT_WINDOW_MS = 10_000;
/** How long a request may take to answer, and to arrive in full. hls.js's limits for segments. */
const FIRST_BYTE_TIMEOUT_MS = 10_000;
const BODY_TIMEOUT_MS = 120_000;
/** Codec families that live in a separate audio rendition when a variant names an audio group. */
const AUDIO_CODEC = /^(mp4a|ac-3|ec-3|opus|flac)/;

type MediaSourceLike = MediaSource;
type MediaSourceClass = { new (): MediaSourceLike; isTypeSupported(type: string): boolean };

/** The browser's Media Source class: ManagedMediaSource where it exists (iOS needs it), else MediaSource. */
const mediaSourceClass = (): MediaSourceClass | null =>
  ((globalThis as { ManagedMediaSource?: MediaSourceClass }).ManagedMediaSource ?? (globalThis as { MediaSource?: MediaSourceClass }).MediaSource) ?? null;

/** True when this browser has Media Source Extensions with H.264 in fragmented MP4. */
export const isMicroSupported = (): boolean => mediaSourceClass()?.isTypeSupported('video/mp4; codecs="avc1.42e01e"') === true;

/** An HTTP failure: a 4xx won't fix itself by retrying, a network failure may. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
  }
}

/** The connection failed (offline, DNS, CORS): retrying may help. */
class NetworkError extends Error {}

/** Fetches and reads the body, turning connection failures into {@link NetworkError} and HTTP failures into {@link HttpError}. */
const request = async <Body>(url: string, signal: AbortSignal, read: (response: Response) => Promise<Body>): Promise<Body> => {
  // A request that never answers (a captive portal, a connection lost in a network switch) must not hang the engine.
  // AbortSignal.any would be shorter, but iOS 17.1 to 17.3 lacks it.
  const timeout = new AbortController();
  const cancel = (): void => timeout.abort();
  signal.addEventListener('abort', cancel);
  let timer = setTimeout(cancel, FIRST_BYTE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: timeout.signal });
    clearTimeout(timer);
    timer = setTimeout(cancel, BODY_TIMEOUT_MS);
    if (!response.ok) throw new HttpError(response.status, url);
    // Inside the try: a connection can drop half-way through the body.
    return await read(response);
  } catch (error) {
    if (signal.aborted || error instanceof HttpError) throw error;
    throw new NetworkError(timeout.signal.aborted ? 'timeout' : error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
};

/** Resolves once the event fires. */
const once = (target: EventTarget, type: string): Promise<void> => new Promise((resolve) => target.addEventListener(type, () => resolve(), { once: true }));

export const createMicroEngine = (options: EngineOptions, events: EngineEvents): Engine => {
  const { video, source } = options;
  const MediaSourceType = mediaSourceClass()!;
  const abort = new AbortController();
  const knownBandwidth = getBandwidthEstimate();

  let isDestroyed = false;
  let isFailed = false;
  let wantsLoad = false;
  let isPlaying = false;
  let isBusy = false;
  let isLoaderStopped = false;
  let hasPreloaded = false;
  let networkRetries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let isRetryPending = false;
  let frozenTimer: ReturnType<typeof setInterval> | undefined;
  let lastCheckedTime = -1;
  let frozenChecks = 0;

  // Renditions, lowest bitrate first, and the quality policy over them.
  let levels: (Variant & { order: number })[] = [];
  let firstLevel = 0;
  let sizeCap = 0;
  let previousSizeCap = -1;
  let upgradeCeiling = -1;
  let loadLevel = 0;
  let hasChosenLevel = false;
  let keepsLoop = false;
  const playlists = new Map<number, Promise<MediaPlaylist>>();
  const initSegments = new Map<string, Promise<Uint8Array>>();
  const parameterSets = new Map<string, ParameterSets>();
  /** The stream's clock, from the first segment: every later segment and rendition joins it without gaps. */
  /** The stream's clocks, one per discontinuity, each from its first segment: later segments join it without gaps. */
  const timelines = new Map<number, Timeline>();
  const fmp4Offsets = new Map<number, number>();

  // What the SourceBuffer holds.
  const mediaSource = new MediaSourceType();
  const objectUrl = URL.createObjectURL(mediaSource);
  let sourceBuffer: SourceBuffer | null = null;
  let bufferType: string | null = null;
  let bufferLevel = -1;
  let bufferInitKey: string | null = null;
  let sequence = 0;
  let segments = 0;
  let bytes = 0;
  /**
   * The segments in the buffer, by index. `start` is where the media really starts (playlists round theirs);
   * `probe` is a time the browser held of it right after the append, which `forgetEvicted` checks later.
   */
  const appended = new Map<number, { start: number; probe: number }>();
  /** When each segment of each rendition was downloaded: the guard against downloading in circles. */
  const downloads = new Map<string, number[]>();
  let currentPlaylist: MediaPlaylist | null = null;

  const fail = (reason: string): void => {
    if (isDestroyed || isFailed) return;
    isFailed = true;
    clearTimeout(retryTimer);
    abort.abort();
    events.onFatal(`micro: ${reason}`);
  };

  /** Turns an exception into the right kind of failure. */
  const failWith = (error: unknown): void => {
    if (isDestroyed || abort.signal.aborted) return;
    if (error instanceof UnsupportedStreamError) fail(`unsupported stream: ${error.message}`);
    else if (error instanceof NetworkError) fail(`network: ${error.message}`);
    else fail(error instanceof Error ? error.message : String(error));
  };

  const fetchBytes = async (url: string): Promise<{ data: Uint8Array; milliseconds: number }> => {
    const started = performance.now();
    const data = new Uint8Array(await request(url, abort.signal, (response) => response.arrayBuffer()));
    return { data, milliseconds: Math.max(1, performance.now() - started) };
  };

  const fetchText = (url: string): Promise<string> => request(url, abort.signal, (response) => response.text());

  /** Highest rendition within the size cap whose bitrate fits in `share` of the bandwidth. */
  const affordableLevel = (bandwidth: number, share: number, ceiling = sizeCap): number =>
    levels.reduce((best, level, index) => (index <= ceiling && level.bitrate <= bandwidth * share ? index : best), 0);

  /** Recomputes the highest rendition the element's size needs. */
  const applyCap = (): void => {
    if (!levels.length) return;
    const sized = levels.find((level) => level.width && level.height);
    const aspect = sized ? sized.width / sized.height : 16 / 9;
    previousSizeCap = sizeCap;
    sizeCap = pickCapIndex(levels, requiredWidth(options.box(), aspect, servedDpr()), options.maxTier);
    // An element that grew needs more pixels: allow the upgrade for segments not yet loaded.
    if (hasChosenLevel && sizeCap > previousSizeCap && sizeCap > upgradeCeiling) upgradeCeiling = sizeCap;
    if (hasChosenLevel && upgradeCeiling >= 0) loadLevel = Math.min(sizeCap, upgradeCeiling);
  };

  /** The start rendition: from a known bandwidth, or the playlist's first one (Mux lists a middle one first). */
  const startLevel = (): number => {
    if (knownBandwidth === null) return Math.min(firstLevel, sizeCap);
    if (!options.isUrgent() || knownBandwidth >= UNLIMITED_ESTIMATE) return affordableLevel(knownBandwidth, UPGRADE_HEADROOM);
    return affordableLevel(knownBandwidth, QUICK_START_HEADROOM);
  };

  const playlistFor = (level: number): Promise<MediaPlaylist> => {
    let playlist = playlists.get(level);
    if (!playlist) {
      const { uri } = levels[level]!;
      playlist = fetchText(uri).then((text) => parseMediaPlaylist(text, uri));
      playlists.set(level, playlist);
      playlist.catch(() => playlists.delete(level));
    }
    return playlist;
  };

  const initFor = (uri: string): Promise<Uint8Array> => {
    let init = initSegments.get(uri);
    if (!init) {
      init = fetchBytes(uri).then(({ data }) => data);
      initSegments.set(uri, init);
      init.catch(() => initSegments.delete(uri));
    }
    return init;
  };

  /** Appends one buffer and waits for it, making room behind the playhead once if the browser is full. */
  const append = async (data: Uint8Array): Promise<void> => {
    const buffer = sourceBuffer!;
    if (buffer.updating) await once(buffer, 'updateend');
    try {
      buffer.appendBuffer(data as Uint8Array<ArrayBuffer>);
    } catch (error) {
      // Evict up to the segment that plays: a cut inside it would take its whole GOP, playhead included.
      const playing = Math.max(0, ...[...appended.values()].map(({ start }) => start).filter((start) => start <= video.currentTime));
      if ((error as DOMException).name !== 'QuotaExceededError' || playing <= 0) throw error;
      events.log('buffer full, evicting behind the playhead');
      await remove(0, playing);
      buffer.appendBuffer(data as Uint8Array<ArrayBuffer>);
    }
    await once(buffer, 'updateend');
  };

  const remove = async (start: number, end: number): Promise<void> => {
    const buffer = sourceBuffer;
    if (!buffer || end <= start) return;
    if (buffer.updating) await once(buffer, 'updateend');
    buffer.remove(start, end);
    await once(buffer, 'updateend');
    // Forget what the removal took, so it loads again when needed. The browser removes whole GOPs, and the
    // playlist's times drift from the media's, so the buffer itself says what is gone.
    forgetEvicted();
  };

  /**
   * Makes the SourceBuffer accept a segment: creates it, or switches its type, and appends the init segment whenever
   * it changes: a new rendition, a discontinuity, new parameter sets.
   *
   * @param initKey - Identifies the init segment's content
   */
  const prepareBuffer = async (type: string, level: number, initKey: string, init: Uint8Array): Promise<void> => {
    if (!sourceBuffer) {
      if (!MediaSourceType.isTypeSupported(type)) throw new UnsupportedStreamError(`${type} not supported`);
      sourceBuffer = mediaSource.addSourceBuffer(type);
      sourceBuffer.mode = 'segments';
      sourceBuffer.addEventListener('error', () => fail('SourceBuffer error'));
      // ManagedMediaSource (Safari) evicts on its own and says so here.
      sourceBuffer.addEventListener('bufferedchange', (event) => {
        if (!(event as Event & { removedRanges?: TimeRanges }).removedRanges?.length || !forgetEvicted()) return;
        isLoaderStopped = false;
        void pump();
      });
      bufferType = type;
    } else if (type !== bufferType) {
      if (typeof sourceBuffer.changeType !== 'function') throw new UnsupportedStreamError('changeType missing');
      if (sourceBuffer.updating) await once(sourceBuffer, 'updateend');
      sourceBuffer.changeType(type);
      bufferType = type;
    }
    if (initKey !== bufferInitKey) {
      await append(init);
      bufferInitKey = initKey;
    }
    bufferLevel = level;
  };

  /** The `video/mp4` type of an fMP4 variant. Its own audio group lives elsewhere, so its audio codecs don't count. */
  const fmp4Type = (variant: Variant): string => {
    const codecs = variant.codecs
      .split(',')
      .map((codec) => codec.trim())
      .filter((codec) => codec && !(variant.audioGroup && AUDIO_CODEC.test(codec)));
    if (!codecs.length) throw new UnsupportedStreamError('fMP4 variant without CODECS');
    return `video/mp4; codecs="${codecs.join(',')}"`;
  };

  /**
   * Rejects a segment whose own clock puts it far from where the playlist does: another rendition's clock, or a
   * jump in the timestamps. Appended there, it would leave a hole that the index bookkeeping can't see.
   */
  const assertOnTimeline = (index: number, segment: { start: number }, start: number): void => {
    if (Math.abs(start - segment.start) > 1 + segment.start * 0.01) {
      throw new Error(`segment ${index} sits at ${start.toFixed(2)} s, the playlist says ${segment.start.toFixed(2)} s`);
    }
  };

  /**
   * A time inside what the browser buffered of a segment just appended. Throws when the append left nothing where
   * the segment belongs: the index bookkeeping could never notice that hole.
   */
  const probeOf = (index: number, start: number, duration: number): number => {
    const { buffered } = video;
    let best: { from: number; to: number } | null = null;
    for (let range = 0; range < buffered.length; range += 1) {
      const from = Math.max(start, buffered.start(range));
      const to = Math.min(start + duration, buffered.end(range));
      if (to > from && (!best || to - from > best.to - best.from)) best = { from, to };
    }
    if (!best) throw new Error(`segment ${index} left nothing in the buffer`);
    return (best.from + best.to) / 2;
  };

  /** Downloads one segment at a level and appends it. */
  const loadSegment = async (index: number, level: number, playlist: MediaPlaylist): Promise<void> => {
    const segment = playlist.segments[index]!;
    // A guard against downloading in circles, which would bill the same seconds again and again.
    if (appended.has(index)) throw new Error(`segment ${index} requested while buffered`);
    const now = performance.now();
    const recent = (downloads.get(`${level}:${index}`) ?? []).filter((at) => now - at < REPEAT_WINDOW_MS);
    if (recent.length >= MAX_REPEATS) throw new Error(`segment ${index} downloaded ${recent.length} times in ${REPEAT_WINDOW_MS / 1000} s`);
    const { data, milliseconds } = await fetchBytes(segment.uri);
    if (isDestroyed) return;
    // Only what arrived counts: a failed attempt delivered nothing, and its retry must reach the network.
    downloads.set(`${level}:${index}`, [...recent, now]);
    segments += 1;
    bytes += data.length;
    networkRetries = 0;
    const measured = (data.length * 8 * 1000) / milliseconds;
    setBandwidthEstimate(measured);
    if (!hasChosenLevel && chooseLoopLevel(level, measured)) return;

    const variant = levels[level]!;
    let start = segment.start;
    if (segment.initUri) {
      const init = await initFor(segment.initUri);
      await prepareBuffer(fmp4Type(variant), level, segment.initUri, init);
      // One offset per discontinuity, from its first segment: the packager's clock stays continuous across segments
      // and renditions, where the playlist's rounded durations would leave gaps.
      const timescale = readTimescale(init);
      const decodeTime = readBaseDecodeTime(data);
      if (!fmp4Offsets.has(segment.discontinuity)) fmp4Offsets.set(segment.discontinuity, timescale && decodeTime !== null ? segment.start - decodeTime / timescale : 0);
      const fmp4Offset = fmp4Offsets.get(segment.discontinuity)!;
      if (timescale && decodeTime !== null) start = decodeTime / timescale + fmp4Offset;
      assertOnTimeline(index, segment, start);
      if (sourceBuffer!.timestampOffset !== fmp4Offset) {
        if (sourceBuffer!.updating) await once(sourceBuffer!, 'updateend');
        sourceBuffer!.timestampOffset = fmp4Offset;
      }
      await append(data);
    } else {
      const setsKey = `${level}:${segment.discontinuity}`;
      const remuxed = remuxSegment(data, segment, variant, (sequence += 1), parameterSets.get(setsKey) ?? null, timelines.get(segment.discontinuity) ?? null);
      parameterSets.set(setsKey, remuxed.parameterSets);
      timelines.set(segment.discontinuity, remuxed.timeline);
      start = (readBaseDecodeTime(remuxed.media) ?? 0) / 90_000;
      assertOnTimeline(index, segment, start);
      const { sps, pps } = remuxed.parameterSets;
      await prepareBuffer(`video/mp4; codecs="${remuxed.codec}"`, level, `${level}:${[sps, ...pps].map((set) => set.join('.')).join('|')}`, remuxed.init);
      await append(remuxed.media);
    }
    appended.set(index, { start, probe: probeOf(index, start, segment.duration) });
    if (!hasPreloaded) {
      hasPreloaded = true;
      skipStartGap();
      events.onPreloaded();
    }
  };

  /**
   * Settles the loop's rendition after the first segment measured the connection. A kept loop stays in one
   * rendition: an upgrade would mean downloading buffered seconds again.
   *
   * @returns True when the preload restarted at a better rendition, so the segment just loaded is not appended
   */
  const chooseLoopLevel = (first: number, measured: number): boolean => {
    hasChosenLevel = true;
    const affordable = affordableLevel(measured, UPGRADE_HEADROOM);
    upgradeCeiling = keepsLoop ? (knownBandwidth === null ? Math.max(affordable, first) : first) : affordable;
    loadLevel = Math.min(sizeCap, upgradeCeiling);
    // Started blind, off screen, and the connection allows more, before anything played: start over there, so the
    // whole loop is in the better rendition. A visible video doesn't restart: a visitor is waiting for it.
    if (keepsLoop && loadLevel > first && !options.isUrgent() && !isPlaying && video.paused && !video.played.length) {
      events.log(`connection allows level ${loadLevel}; restarting the preload there`);
      return true;
    }
    return false;
  };

  /** Moves a paused, never-played video onto the start of its buffer when that lies just ahead. */
  const skipStartGap = (): void => {
    if (!video.paused || video.played.length || !video.buffered.length) return;
    const start = video.buffered.start(0);
    if (start > video.currentTime && start - video.currentTime <= START_GAP_SECONDS) video.currentTime = start;
  };

  /** The next segment to fetch, or null when the buffer is where it should be. */
  const nextSegment = (playlist: MediaPlaylist): number | null => {
    const target = isPlaying ? options.bufferSeconds : PRELOAD_SECONDS;
    const time = video.currentTime;
    const ahead = bufferedAhead(video.buffered, time);
    if (ahead >= target) return null;
    // What the browser dropped since must load again; a hole ahead would otherwise hide behind its index, and
    // every segment after it would load while the playhead waits.
    forgetEvicted();
    // Segments are tracked by index, not by buffered time: a packager's timestamps can end a segment a few frames
    // before the playlist says, and that must not look like a missing segment.
    const { segments } = playlist;
    const current = currentIndex(playlist, time);
    for (let index = current; index < segments.length; index += 1) if (!appended.has(index)) return index;
    // The rest is in. A loop needs its start again as the end comes near, when that is no longer buffered. The
    // seconds left before the loop point and the seconds buffered after it count as one buffer.
    if (!options.isLooping || ahead + bufferedAhead(video.buffered, 0) >= target) return null;
    for (let index = 0; index < current; index += 1) if (!appended.has(index)) return index;
    return null;
  };

  /** Index of the segment at `time`; the number of segments when `time` lies past the last one. */
  const currentIndex = (playlist: MediaPlaylist, time: number): number => {
    const found = playlist.segments.findIndex((segment) => segment.start + segment.duration > time + EDGE_SECONDS);
    return found < 0 ? playlist.segments.length : found;
  };

  /**
   * Once everything from the playhead to the last segment is in, ends the stream, so the video can end or loop.
   * Earlier segments may be missing: a trimmed back buffer, or an eviction. Appending them later reopens the stream.
   * Stops the loader for good when the whole loop is kept.
   */
  const finishIfComplete = (playlist: MediaPlaylist): void => {
    const last = playlist.segments.length - 1;
    for (let index = Math.min(currentIndex(playlist, video.currentTime), last); index <= last; index += 1) if (!appended.has(index)) return;
    if (mediaSource.readyState === 'open' && !sourceBuffer?.updating) {
      try {
        mediaSource.endOfStream();
      } catch {
        // Already ending: harmless.
      }
    }
    if (keepsLoop && !isLoaderStopped && appended.size > last && isFullyBuffered(video.buffered, playlist.duration)) {
      isLoaderStopped = true;
      events.log('loop fully buffered, loader stopped');
    }
  };

  /** Drops what is far behind the playhead, for loops too large to keep. */
  const trimBackBuffer = async (): Promise<void> => {
    if (keepsLoop) return;
    // Trim only once the forward buffer is full. Near the loop point it never is, and what loads then is the start
    // of the next pass: trimming it would download it again and again.
    if (bufferedAhead(video.buffered, video.currentTime) < options.bufferSeconds) return;
    const end = video.currentTime - PARTIAL_BACK_BUFFER_SECONDS;
    if (end > 0 && video.buffered.length && video.buffered.start(0) < end) await remove(0, end);
  };

  let retry = (): void => {};

  /**
   * After a failed request: schedules `again` when retrying may help.
   *
   * @returns False when the failure is final, for the caller to report
   */
  const retryLater = (error: unknown, again: () => void): boolean => {
    const status = error instanceof NetworkError ? 0 : error instanceof HttpError ? error.status : null;
    const delay = status === null ? null : retryDelay(status, networkRetries, segments > 0);
    if (delay === null || isDestroyed) return false;
    networkRetries += 1;
    events.log(`network error, retrying in ${delay} ms`, (error as Error).message);
    // Until the timer fires, no other trigger may retry: `timeupdate` alone would use up every retry in a second.
    isRetryPending = true;
    retry = () => {
      isRetryPending = false;
      again();
    };
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => retry(), delay);
    return true;
  };

  /** The browser says the connection is back: don't wait for the timer, and start counting retries afresh. */
  const onOnline = (): void => {
    if (!isRetryPending) return;
    clearTimeout(retryTimer);
    networkRetries = 0;
    retry();
  };

  /** Loads what the buffer needs next. Runs whenever something changes; does nothing when nothing is due. */
  const pump = async (): Promise<void> => {
    if (isDestroyed || isFailed || isBusy || isRetryPending || !wantsLoad || isLoaderStopped || !levels.length || mediaSource.readyState === 'closed') return;
    isBusy = true;
    try {
      const level = Math.min(loadLevel, levels.length - 1);
      const playlist = await playlistFor(level);
      if (isDestroyed) return;
      currentPlaylist = playlist;
      if (Number.isNaN(mediaSource.duration) && mediaSource.readyState === 'open') mediaSource.duration = playlist.duration;
      const index = nextSegment(playlist);
      if (index === null) {
        finishIfComplete(playlist);
        return;
      }
      await loadSegment(index, level, playlist);
      if (isDestroyed) return;
      // Not appended when the preload restarted at a better rendition; the next run loads it there.
      if (appended.has(index)) {
        finishIfComplete(playlist);
        await trimBackBuffer();
      }
    } catch (error) {
      if (retryLater(error, () => void pump())) return;
      failWith(error);
      return;
    } finally {
      isBusy = false;
    }
    queueMicrotask(() => void pump());
  };

  /** WebKit can leave a playing video frozen with data ahead; seeking in place unfreezes it. */
  const unfreeze = (): void => {
    const time = video.currentTime;
    const isFrozen = time === lastCheckedTime && !video.paused && !video.seeking && !video.ended && video.readyState >= HTMLMediaElement.HAVE_METADATA;
    lastCheckedTime = time;
    if (!isFrozen) {
      frozenChecks = 0;
      return;
    }
    const hasSkipped = skipHole(time);
    // A later range counts as data ahead only when nothing is on its way to fill the space before it.
    const isLoading = isBusy || isRetryPending;
    const hasDataAhead =
      hasSkipped ||
      bufferedAhead(video.buffered, time) >= STALL_BUFFER_SECONDS ||
      (!isLoading && Array.from({ length: video.buffered.length }, (_, range) => video.buffered.start(range)).some((start) => start > time));
    if (!hasDataAhead) {
      // Frozen for lack of data: don't depend on a `waiting` event, which WebKit doesn't always send.
      if (!isLoading) onWaiting();
      return;
    }
    // A watchdog: frozen with data ahead that seeking doesn't release. Reported as an error, never a silent freeze.
    frozenChecks += 1;
    if (frozenChecks >= FROZEN_LIMIT_CHECKS) {
      fail(`playhead frozen at ${time.toFixed(3)} s for ${frozenChecks} s with data ahead`);
      return;
    }
    if (hasSkipped) return;
    // In place first; then a step forward, past a frame the decoder may be stuck on (hls.js nudges the same way).
    const nudge = frozenChecks > 2 ? 0.1 : 0;
    events.log(`playhead frozen at ${time.toFixed(3)} with data ahead; seeking ${nudge ? 'forward' : 'in place'}`);
    video.currentTime = time + nudge;
  };

  /** A stall: the browser evicted part of a kept loop, or the playhead sits just before a small gap. */
  const onWaiting = (): void => {
    const time = video.currentTime;
    if (skipHole(time)) return;
    if (bufferedAhead(video.buffered, time) >= STALL_BUFFER_SECONDS) return;
    // Forget only the segments the browser really evicted. WebKit also stalls for a moment at the loop wrap, with
    // the playhead at the end and the whole loop still buffered; that must not cost a single download.
    const evicted = forgetEvicted();
    if (evicted && isLoaderStopped) {
      isLoaderStopped = false;
      events.log(`${evicted} segment(s) of the loop are no longer buffered, loader restarted`);
    }
    void pump();
  };

  /**
   * Moves a stalled playhead over a small hole between two buffered ranges. `bufferedAhead` reads across such
   * holes; Chromium and WebKit don't play across them.
   *
   * @returns True when it moved the playhead
   */
  const skipHole = (time: number): boolean => {
    const { buffered } = video;
    let next: number | null = null;
    for (let index = 0; index < buffered.length; index += 1) {
      const start = buffered.start(index);
      // Well inside a range: no hole here. Chromium stalls a few frames before a range ends, hence the margin.
      if (start <= time && buffered.end(index) - time > HOLE_EDGE_SECONDS) return false;
      if (start > time && (next === null || start < next)) next = start;
    }
    // A small hole is always jumped. A larger one only when every segment around it is in the buffer: then the hole
    // is in the media itself. Otherwise a segment is still missing, and the loader fetches it instead.
    if (next === null || (next - time > MAX_HOLE_SECONDS && !isHoleInMedia(time, next))) return false;
    events.log(`skipping a ${(next - time).toFixed(3)} s gap`);
    // Just inside the range: a seek to its exact start can land a hair short of it and stall again.
    video.currentTime = next + HOLE_PADDING_SECONDS;
    return true;
  };

  /** True when every segment from `from` to `to` is in the buffer, so a hole between them comes from the media. */
  const isHoleInMedia = (from: number, to: number): boolean => {
    if (!currentPlaylist) return false;
    const last = Math.min(currentIndex(currentPlaylist, to), currentPlaylist.segments.length - 1);
    for (let index = currentIndex(currentPlaylist, from); index <= last; index += 1) if (!appended.has(index)) return false;
    return true;
  };

  /** Drops segments from `appended` that the browser no longer holds. Returns how many it dropped. */
  const forgetEvicted = (): number => {
    const { buffered } = video;
    let count = 0;
    for (const [index, { probe: middle }] of [...appended]) {
      const isBuffered = Array.from({ length: buffered.length }, (_, range) => range).some((range) => buffered.start(range) <= middle && buffered.end(range) >= middle);
      if (!isBuffered) {
        appended.delete(index);
        count += 1;
      }
    }
    return count;
  };

  const onTimeUpdate = (): void => void pump();
  const onVideoError = (): void => fail(`video error ${video.error?.code ?? ''} ${video.error?.message ?? ''}`.trim());

  video.addEventListener('waiting', onWaiting);
  video.addEventListener('timeupdate', onTimeUpdate);
  video.addEventListener('error', onVideoError);
  globalThis.addEventListener('online', onOnline);
  // A closed MediaSource takes no more data: an error, never a silent freeze.
  mediaSource.addEventListener('sourceclose', () => fail('MediaSource closed'));
  video.src = objectUrl;

  const setUp = async (): Promise<void> => {
    const url = new URL(streamUrl(source, options.maxTier), document.baseURI).href;
    const [text] = await Promise.all([fetchText(url), mediaSource.readyState === 'open' ? Promise.resolve() : once(mediaSource, 'sourceopen')]);
    if (isDestroyed) return;
    const variants = parseMultivariant(text, url).map((variant, order) => ({ ...variant, order }));
    // Video only, for now: a separate audio track is a feature this engine doesn't have yet.
    if (options.isAudioIncluded && variants.some((variant) => variant.audioGroup)) throw new UnsupportedStreamError('separate audio track requested');
    levels = [...variants].sort((a, b) => a.bitrate - b.bitrate);
    firstLevel = levels.findIndex((level) => level.order === 0);
    applyCap();
    loadLevel = startLevel();
    const capBitrate = levels[sizeCap]?.bitrate ?? 0;
    const playlist = await playlistFor(loadLevel);
    keepsLoop = options.isLooping && loopMegabytes(playlist.duration, capBitrate) <= options.maxLoopMegabytes;
    void pump();
  };
  const start = (): void => {
    setUp().catch((error: unknown) => {
      if (!retryLater(error, start)) failWith(error);
    });
  };
  start();

  return {
    preload: () => {
      wantsLoad = true;
      void pump();
    },
    setPlaying: (shouldPlay) => {
      isPlaying = shouldPlay;
      clearInterval(frozenTimer);
      lastCheckedTime = -1;
      frozenChecks = 0;
      if (shouldPlay) {
        frozenTimer = setInterval(unfreeze, FROZEN_CHECK_MS);
        wantsLoad = true;
      }
      void pump();
    },
    resize: () => {
      applyCap();
      void pump();
    },
    stats: () => ({
      engine: 'micro',
      bufferedAhead: bufferedAhead(video.buffered, video.currentTime),
      segments,
      bytes,
      height: levels[bufferLevel >= 0 ? bufferLevel : loadLevel]?.height ?? null,
      capHeight: levels[sizeCap]?.height ?? null,
      isFullyBuffered: isLoaderStopped,
      keepsLoop,
      initialEstimate: knownBandwidth,
    }),
    destroy: () => {
      isDestroyed = true;
      abort.abort();
      clearTimeout(retryTimer);
      clearInterval(frozenTimer);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('error', onVideoError);
      globalThis.removeEventListener('online', onOnline);
      // Emptying the source is what makes the browser drop the buffer.
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
    },
  };
};
