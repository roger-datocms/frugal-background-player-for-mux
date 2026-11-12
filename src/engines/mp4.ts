import { bufferedAhead } from '../buffer.js';
import type { Source } from '../mux.js';
import { servedDpr } from './policy.js';
import type { Engine, EngineEvents, EngineOptions } from './types.js';

/**
 * The MP4 files Mux makes with `mp4_support: "standard"`, as DatoCMS creates every video, named by the height of their
 * shorter side. `low` always exists; `medium` and `high` only when the source is large enough.
 */
const RENDITIONS = [
  { name: 'low', size: 270 },
  { name: 'medium', size: 480 },
  { name: 'high', size: 1080 },
] as const;

/**
 * The MP4 files to try for a source, best fit first, then each smaller one.
 *
 * @returns No URLs for sources without MP4 files: HLS URLs, and Mux clips (MP4 files hold the whole asset)
 */
export const mp4Urls = (source: Source, box: { width: number; height: number }, dpr: number, maxTier: number | null): string[] => {
  if (source.kind !== 'mux' || source.clipStart !== null || source.clipEnd !== null) return [];
  const allowed = RENDITIONS.filter((rendition) => maxTier === null || rendition.size <= maxTier);
  const candidates = allowed.length > 0 ? allowed : RENDITIONS.slice(0, 1);
  // The shorter side of the box approximates the shorter side of the video that covers it.
  const needed = Math.min(box.width, box.height) * dpr;
  const fit = candidates.findIndex((rendition) => rendition.size >= needed);
  const best = fit === -1 ? candidates.length - 1 : fit;
  return candidates
    .slice(0, best + 1)
    .reverse()
    .map(({ name }) => `https://stream.${source.domain}/${encodeURIComponent(source.playbackId)}/${name}.mp4`);
};

/**
 * Plays one of Mux's MP4 files with the browser's own player: no streaming code at all. The last resort when a
 * streaming engine fails. The browser decides how much to download; quality is fixed for the session.
 */
export const createMp4Engine = (options: EngineOptions, events: EngineEvents): Engine => {
  const { video } = options;
  const urls = mp4Urls(options.source, options.box(), servedDpr(), options.maxTier);
  let index = 0;
  let wantsSource = false;
  let isDestroyed = false;

  const onLoadedData = (): void => events.onPreloaded();
  // A missing file fails like any other: try the next smaller one.
  const onError = (): void => {
    if (isDestroyed) return;
    index += 1;
    const next = urls[index];
    if (next === undefined) {
      events.onFatal(`mp4: none of ${urls.length} MP4 files played (${video.error?.message || `code ${video.error?.code ?? 'unknown'}`})`);
      return;
    }
    events.log('mp4: trying', next);
    video.src = next;
  };
  const setSource = (): void => {
    wantsSource = true;
    if (isDestroyed || video.getAttribute('src')) return;
    events.log('mp4: playing', urls[index]);
    video.src = urls[index]!;
  };

  video.preload = 'metadata';
  video.addEventListener('loadeddata', onLoadedData);
  video.addEventListener('error', onError);

  return {
    preload: () => {
      setSource();
      queueMicrotask(events.onPreloaded);
    },
    setPlaying: (isPlaying) => {
      if (isPlaying || wantsSource) setSource();
    },
    resize: () => {},
    stats: () => ({
      engine: 'mp4',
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
      video.removeAttribute('src');
      video.load();
    },
  };
};
