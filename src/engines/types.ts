import type { Source } from '../mux.js';

/** The engines a page can choose between. */
export type EngineName = 'micro' | 'hls.js' | 'native';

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
  /** Download a separate audio track. Off, an engine loads video only; the video is muted anyway. */
  isAudioIncluded: boolean;
};

export type EngineEvents = {
  /** The first segment is buffered. */
  onPreloaded: () => void;
  /**
   * Playback can't continue.
   *
   * @param canFallBack - The failure is one the next engine in line may not share (unlike a missing video)
   */
  onFatal: (reason: string, canFallBack: boolean) => void;
  log: (...args: unknown[]) => void;
};

export type EngineStats = {
  /** The engine that plays the video. */
  engine: EngineName;
  /** Seconds buffered ahead of the playhead. */
  bufferedAhead: number;
  /** Media segments downloaded so far (not counted by `native`). */
  segments: number;
  /** Bytes of media segments downloaded so far (not counted by `native`). */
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

