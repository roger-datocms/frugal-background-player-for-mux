import { canPlayNativeHls, createNativeEngine } from './native.js';
import type { Source } from '../mux.js';
import type { Engine, EngineEvents, EngineName, EngineOptions } from './types.js';

export type { Engine, EngineEvents, EngineName, EngineOptions, EngineStats } from './types.js';
export { canPlayNativeHls } from './native.js';
export { MAX_DPR } from './policy.js';

const PACKAGE_NAME = 'unofficial-smart-background-player-for-mux';

export type CreateEngine = (options: EngineOptions, events: EngineEvents) => Engine;

/** Engines a page adds with an import of its own (`…/micro`). They are part of the page's bundle, never loaded on demand. */
const registered = new Map<EngineName, () => CreateEngine | string>();
let hasWarnedAboutMicro = false;

/**
 * Adds an engine that the page imports itself.
 *
 * @param resolve - Returns the engine's constructor, or the reason it can't run in this browser
 */
export const registerEngine = (name: EngineName, resolve: () => CreateEngine | string): void => {
  registered.set(name, resolve);
};

/**
 * Each engine resolves to its constructor, or to the reason it can't run in this browser. hls.js and the MP4 player
 * load their code on first use, so a page pays only for what it uses. The micro engine is small, so the page imports
 * it (`…/micro`) and it comes with the page's own bundle.
 */
const ENGINES: Record<EngineName, (options: EngineOptions) => Promise<CreateEngine | string>> = {
  micro: async () => {
    // The module that registers the engine may evaluate right after the element's: let it.
    await null;
    const resolve = registered.get('micro');
    if (resolve) return resolve();
    if (!hasWarnedAboutMicro) console.error(`[background-player] engine="micro" needs its own import: import '${PACKAGE_NAME}/micro'`);
    hasWarnedAboutMicro = true;
    return `the micro engine is not imported (import '${PACKAGE_NAME}/micro')`;
  },
  'hls.js': async () => {
    const { createHlsEngine, loadHls } = await import('./hlsjs.js');
    const HlsClass = await loadHls();
    if (!HlsClass) return 'hls.js could not be loaded';
    return HlsClass.isSupported() ? (options, events) => createHlsEngine(HlsClass, options, events) : 'this browser has no Media Source Extensions';
  },
  native: async ({ video }) => (canPlayNativeHls(video) ? createNativeEngine : 'this browser cannot play HLS itself'),
  mp4: async (options) => {
    const { createMp4Engine, mp4Urls } = await import('./mp4.js');
    return mp4Urls(options.source, options.box(), 1, options.maxTier).length > 0 ? createMp4Engine : 'only Mux videos without clipping have MP4 files';
  },
};

/** True when the browser has Media Source Extensions (ManagedMediaSource included) that play H.264. */
const hasMediaSource = (): boolean => {
  const MediaSourceType =
    (globalThis as { ManagedMediaSource?: typeof MediaSource }).ManagedMediaSource ?? (globalThis as { MediaSource?: typeof MediaSource }).MediaSource;
  return MediaSourceType?.isTypeSupported('video/mp4; codecs="avc1.42e01e"') === true;
};

/**
 * The engine an element uses, for good: the one the page names, else hls.js. Both play through Media Source
 * Extensions, so where those are missing (iPhones before iOS 17.1) and the browser plays HLS itself, the element uses
 * the browser's own player instead. Chosen from what the browser supports, before anything plays; afterwards only
 * fallbackPlan's browser players follow it.
 */
export const chooseEngine = (requested: EngineName | null, video: HTMLVideoElement): EngineName => {
  const name = requested ?? 'hls.js';
  return name !== 'native' && !hasMediaSource() && canPlayNativeHls(video) ? 'native' : name;
};

/**
 * The engines an element tries, in order, when one fails: its own, then the browser's own players. Those need no
 * streaming code, so no engine ever depends on another: native HLS where the browser has it, then Mux's MP4 files.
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
export const createEngine = async (name: EngineName, options: EngineOptions, events: EngineEvents): Promise<{ engine: Engine } | { reason: string }> => {
  const create = await ENGINES[name](options);
  return typeof create === 'string' ? { reason: create } : { engine: create(options, events) };
};
