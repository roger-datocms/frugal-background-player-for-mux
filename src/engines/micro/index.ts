import { bufferedAhead, isFullyBuffered } from '../../buffer.js';
import { getBandwidthEstimate, setBandwidthEstimate } from '../../coordinator.js';
import { streamUrl } from '../../mux.js';
import { loopMegabytes, pickCapIndex, requiredWidth } from '../../sizing.js';
import {
  NETWORK_RETRY_DELAYS_MS,
  PRELOAD_SECONDS,
  QUICK_START_HEADROOM,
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
 * It handles one shape of stream well, and reports anything else as a fallback-able failure, so the element moves
 * on to hls.js: live streams, encryption, discontinuities, codecs other than H.264.
 */

/** Back buffer for loops too large to keep whole. It matches the hls.js engine. */
const PARTIAL_BACK_BUFFER_SECONDS = 30;
/** How often a playing video is checked for a frozen playhead. */
const FROZEN_CHECK_MS = 1000;
/** Positions this close to a segment boundary count as inside the next segment. */
const EDGE_SECONDS = 0.05;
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

/** Fetches, turning connection failures into {@link NetworkError} and HTTP failures into {@link HttpError}. */
const request = async (url: string, signal: AbortSignal): Promise<Response> => {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new NetworkError(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) throw new HttpError(response.status, url);
  return response;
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
  let frozenTimer: ReturnType<typeof setInterval> | undefined;
  let lastCheckedTime = -1;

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
  const initSegments = new Map<number, Promise<Uint8Array>>();
  const parameterSets = new Map<number, ParameterSets>();
  /** The stream's clock, from the first segment: every later segment and rendition joins it without gaps. */
  let timeline: Timeline | null = null;
  let fmp4Offset: number | null = null;

  // What the SourceBuffer holds.
  const mediaSource = new MediaSourceType();
  const objectUrl = URL.createObjectURL(mediaSource);
  let sourceBuffer: SourceBuffer | null = null;
  let bufferType: string | null = null;
  let bufferLevel = -1;
  let sequence = 0;
  let segments = 0;
  let bytes = 0;
  /** Indexes of the segments in the buffer. */
  const appended = new Set<number>();
  let currentPlaylist: MediaPlaylist | null = null;

  const fail = (reason: string, canFallBack: boolean): void => {
    if (isDestroyed || isFailed) return;
    isFailed = true;
    clearTimeout(retryTimer);
    abort.abort();
    events.onFatal(`micro: ${reason}`, canFallBack);
  };

  /** Turns an exception into the right kind of failure. */
  const failWith = (error: unknown): void => {
    if (isDestroyed || abort.signal.aborted) return;
    if (error instanceof UnsupportedStreamError) fail(`unsupported stream: ${error.message}`, true);
    else if (error instanceof HttpError && error.status >= 400 && error.status < 500) fail(error.message, false);
    else fail(error instanceof Error ? error.message : String(error), true);
  };

  const fetchBytes = async (url: string): Promise<{ data: Uint8Array; milliseconds: number }> => {
    const started = performance.now();
    const response = await request(url, abort.signal);
    const data = new Uint8Array(await response.arrayBuffer());
    return { data, milliseconds: Math.max(1, performance.now() - started) };
  };

  const fetchText = async (url: string): Promise<string> => {
    const response = await request(url, abort.signal);
    return response.text();
  };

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

  const initFor = (level: number, uri: string): Promise<Uint8Array> => {
    let init = initSegments.get(level);
    if (!init) {
      init = fetchBytes(uri).then(({ data }) => data);
      initSegments.set(level, init);
      init.catch(() => initSegments.delete(level));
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
      if ((error as DOMException).name !== 'QuotaExceededError' || video.currentTime < 2) throw error;
      events.log('buffer full, evicting behind the playhead');
      await remove(0, video.currentTime - 1);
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
    // Forget what the removal took, so it loads again when needed.
    currentPlaylist?.segments.forEach((segment, index) => {
      if (segment.start < end && segment.start + segment.duration > start) appended.delete(index);
    });
  };

  /** Makes the SourceBuffer accept a rendition: creates it, or switches its type and appends the new init segment. */
  const prepareBuffer = async (type: string, level: number, init: Uint8Array): Promise<void> => {
    if (!sourceBuffer) {
      if (!MediaSourceType.isTypeSupported(type)) throw new UnsupportedStreamError(`${type} not supported`);
      sourceBuffer = mediaSource.addSourceBuffer(type);
      sourceBuffer.mode = 'segments';
      sourceBuffer.addEventListener('error', () => fail('SourceBuffer error', true));
      bufferType = type;
    } else if (type !== bufferType) {
      if (typeof sourceBuffer.changeType !== 'function') throw new UnsupportedStreamError('changeType missing');
      if (sourceBuffer.updating) await once(sourceBuffer, 'updateend');
      sourceBuffer.changeType(type);
      bufferType = type;
    }
    if (level !== bufferLevel) {
      await append(init);
      bufferLevel = level;
    }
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

  /** Downloads one segment at a level and appends it. */
  const loadSegment = async (index: number, level: number, playlist: MediaPlaylist): Promise<void> => {
    const segment = playlist.segments[index]!;
    // A guard against downloading in circles, which would bill the same seconds again and again.
    if (appended.has(index)) throw new UnsupportedStreamError(`segment ${index} requested while buffered`);
    const { data, milliseconds } = await fetchBytes(segment.uri);
    if (isDestroyed) return;
    segments += 1;
    bytes += data.length;
    networkRetries = 0;
    const measured = (data.length * 8 * 1000) / milliseconds;
    setBandwidthEstimate(measured);
    if (!hasChosenLevel && chooseLoopLevel(level, measured)) return;

    const variant = levels[level]!;
    if (playlist.initUri) {
      const init = await initFor(level, playlist.initUri);
      await prepareBuffer(fmp4Type(variant), level, init);
      // One offset for the whole stream, from the first segment: the packager's clock stays continuous across
      // segments and renditions, where the playlist's rounded durations would leave gaps.
      if (fmp4Offset === null) {
        const timescale = readTimescale(init);
        const decodeTime = readBaseDecodeTime(data);
        fmp4Offset = timescale && decodeTime !== null ? segment.start - decodeTime / timescale : 0;
      }
      if (sourceBuffer!.timestampOffset !== fmp4Offset) {
        if (sourceBuffer!.updating) await once(sourceBuffer!, 'updateend');
        sourceBuffer!.timestampOffset = fmp4Offset;
      }
      await append(data);
    } else {
      const remuxed = remuxSegment(data, segment, variant, (sequence += 1), parameterSets.get(level) ?? null, timeline);
      parameterSets.set(level, remuxed.parameterSets);
      timeline = remuxed.timeline;
      await prepareBuffer(`video/mp4; codecs="${remuxed.codec}"`, level, remuxed.init);
      await append(remuxed.media);
    }
    appended.add(index);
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
    upgradeCeiling = keepsLoop ? (knownBandwidth === null ? Math.max(affordable, first) : first) : sizeCap;
    loadLevel = keepsLoop ? Math.min(sizeCap, upgradeCeiling) : Math.min(sizeCap, Math.max(affordable, 0));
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
    if (bufferedAhead(video.buffered, time) >= target) return null;
    // Segments are tracked by index, not by buffered time: a packager's timestamps can end a segment a few frames
    // before the playlist says, and that must not look like a missing segment.
    const { segments } = playlist;
    const current = Math.max(0, segments.findIndex((segment) => segment.start + segment.duration > time + EDGE_SECONDS));
    for (let index = current; index < segments.length; index += 1) if (!appended.has(index)) return index;
    // The rest is in. A loop that isn't kept whole needs its start again as the end comes near.
    if (!options.isLooping || keepsLoop) return null;
    for (let index = 0; index < current; index += 1) if (!appended.has(index)) return index;
    return null;
  };

  /** Once every segment is in, ends the stream so the video can loop, and stops for good when the loop is kept. */
  const finishIfComplete = (playlist: MediaPlaylist): void => {
    if (appended.size < playlist.segments.length) return;
    if (mediaSource.readyState === 'open' && !sourceBuffer?.updating) {
      try {
        mediaSource.endOfStream();
      } catch {
        // Already ending: harmless.
      }
    }
    if (keepsLoop && !isLoaderStopped && isFullyBuffered(video.buffered, playlist.duration)) {
      isLoaderStopped = true;
      events.log('loop fully buffered, loader stopped');
    }
  };

  /** Drops what is far behind the playhead, for loops too large to keep. */
  const trimBackBuffer = async (): Promise<void> => {
    if (keepsLoop) return;
    const end = video.currentTime - PARTIAL_BACK_BUFFER_SECONDS;
    if (end > 0 && video.buffered.length && video.buffered.start(0) < end) await remove(0, end);
  };

  /** Loads what the buffer needs next. Runs whenever something changes; does nothing when nothing is due. */
  const pump = async (): Promise<void> => {
    if (isDestroyed || isFailed || isBusy || !wantsLoad || isLoaderStopped || !levels.length || mediaSource.readyState === 'closed') return;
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
      if (error instanceof HttpError && error.status >= 400 && error.status < 500) {
        failWith(error);
        return;
      }
      if (error instanceof NetworkError && !isDestroyed) {
        const delay = NETWORK_RETRY_DELAYS_MS[networkRetries];
        if (delay !== undefined) {
          networkRetries += 1;
          events.log(`network error, retrying in ${delay} ms`, error.message);
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => void pump(), delay);
          return;
        }
        fail(`network: ${error.message}`, false);
        return;
      }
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
    if (!isFrozen || bufferedAhead(video.buffered, time) < STALL_BUFFER_SECONDS) return;
    events.log(`playhead frozen at ${time.toFixed(3)} with data ahead; seeking in place`);
    video.currentTime = time;
  };

  /** A stall: the browser evicted part of a kept loop, or the playhead sits just before a small gap. */
  const onWaiting = (): void => {
    const time = video.currentTime;
    if (bufferedAhead(video.buffered, time) >= STALL_BUFFER_SECONDS) return;
    for (let index = 0; index < video.buffered.length; index += 1) {
      const start = video.buffered.start(index);
      if (start > time && start - time <= START_GAP_SECONDS) {
        events.log(`skipping a ${(start - time).toFixed(3)} s gap`);
        video.currentTime = start;
        return;
      }
    }
    // Forget only the segments the browser really evicted. WebKit also stalls for a moment at the loop wrap, with
    // the playhead at the end and the whole loop still buffered; that must not cost a single download.
    const evicted = forgetEvicted();
    if (evicted && isLoaderStopped) {
      isLoaderStopped = false;
      events.log(`${evicted} segment(s) of the loop are no longer buffered, loader restarted`);
    }
    if (evicted) void pump();
  };

  /** Drops segments from `appended` whose middle is no longer buffered. Returns how many it dropped. */
  const forgetEvicted = (): number => {
    const { buffered } = video;
    let count = 0;
    for (const index of [...appended]) {
      const segment = currentPlaylist?.segments[index];
      if (!segment) continue;
      const middle = segment.start + segment.duration / 2;
      const isBuffered = Array.from({ length: buffered.length }, (_, range) => range).some((range) => buffered.start(range) <= middle && buffered.end(range) >= middle);
      if (!isBuffered) {
        appended.delete(index);
        count += 1;
      }
    }
    return count;
  };

  const onTimeUpdate = (): void => void pump();
  const onVideoError = (): void => fail(`video error ${video.error?.code ?? ''} ${video.error?.message ?? ''}`.trim(), true);

  video.addEventListener('waiting', onWaiting);
  video.addEventListener('timeupdate', onTimeUpdate);
  video.addEventListener('error', onVideoError);
  video.src = objectUrl;

  const setUp = async (): Promise<void> => {
    const url = new URL(streamUrl(source, options.maxTier), document.baseURI).href;
    const [text] = await Promise.all([fetchText(url), mediaSource.readyState === 'open' ? Promise.resolve() : once(mediaSource, 'sourceopen')]);
    if (isDestroyed) return;
    const variants = parseMultivariant(text, url).map((variant, order) => ({ ...variant, order }));
    // Video only: a page that wants the separate audio track gets hls.js.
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
  setUp().catch((error: unknown) => {
    if (error instanceof NetworkError) fail(`network: ${error.message}`, false);
    else failWith(error);
  });

  return {
    preload: () => {
      wantsLoad = true;
      void pump();
    },
    setPlaying: (shouldPlay) => {
      isPlaying = shouldPlay;
      clearInterval(frozenTimer);
      lastCheckedTime = -1;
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
      // Emptying the source is what makes the browser drop the buffer.
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
    },
  };
};
