import Hls from 'hls.js';
import { createHlsEngine } from './hlsjs.js';
import { createMp4Engine, mp4Urls } from './mp4.js';
import { canPlayNativeHls, createNativeEngine } from './native.js';
import type { Source } from '../mux.js';
import type { Engine, EngineEvents, EngineName, EngineOptions } from './types.js';

export type { Engine, EngineEvents, EngineName, EngineOptions, EngineStats } from './types.js';
export { canPlayNativeHls } from './native.js';
export { MAX_DPR } from './policy.js';

type CreateEngine = (options: EngineOptions, events: EngineEvents) => Engine;

/** Each engine resolves to its constructor, or to the reason it can't run in this browser. */
const ENGINES: Record<EngineName, (options: EngineOptions) => CreateEngine | string> = {
  'hls.js': () => (Hls.isSupported() ? createHlsEngine : 'this browser has no Media Source Extensions'),
  native: ({ video }) => (canPlayNativeHls(video) ? createNativeEngine : 'this browser cannot play HLS itself'),
  mp4: (options) =>
    mp4Urls(options.source, options.box(), 1, options.maxTier).length > 0 ? createMp4Engine : 'only Mux videos without clipping have MP4 files',
};

/**
 * The engine an element uses, for good: hls.js, or the browser's own HLS player where Media Source Extensions are
 * missing (iPhones before iOS 17.1). Chosen from what the browser supports, before anything plays; afterwards only
 * fallbackPlan's browser players follow it.
 *
 * @param forced - An engine a test suite forces, or null
 */
export const chooseEngine = (forced: EngineName | null, video: HTMLVideoElement): EngineName => {
  const name = forced ?? 'hls.js';
  return name === 'hls.js' && !Hls.isSupported() && canPlayNativeHls(video) ? 'native' : name;
};

/**
 * The engines an element tries, in order, when one fails: its own, then the browser's own players. Those need no
 * streaming code: native HLS where the browser has it, then Mux's MP4 files.
 */
export const fallbackPlan = (first: EngineName, video: HTMLVideoElement, source: Source): EngineName[] => [
  first,
  ...(first !== 'native' && first !== 'mp4' && canPlayNativeHls(video) ? (['native'] as const) : []),
  // Only Mux videos have MP4 files, and only whole ones: a file can't be clipped.
  ...(first !== 'mp4' && source.kind === 'mux' && source.clipStart === null && source.clipEnd === null ? (['mp4'] as const) : []),
];

/**
 * Creates one engine.
 *
 * @returns The engine, or why it can't run in this browser
 */
export const createEngine = (name: EngineName, options: EngineOptions, events: EngineEvents): { engine: Engine } | { reason: string } => {
  const create = ENGINES[name](options);
  return typeof create === 'string' ? { reason: create } : { engine: create(options, events) };
};
