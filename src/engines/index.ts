import { canPlayNativeHls, createNativeEngine } from './native.js';
import type { Engine, EngineEvents, EngineName, EngineOptions } from './types.js';

export type { Engine, EngineEvents, EngineName, EngineOptions, EngineStats } from './types.js';
export { canPlayNativeHls } from './native.js';
export { MAX_DPR } from './policy.js';

type CreateEngine = (options: EngineOptions, events: EngineEvents) => Engine;

/**
 * Each engine resolves to its constructor, or to the reason it can't run in this browser. Engines load their code on
 * first use, so a page pays only for the ones it reaches.
 */
const ENGINES: Record<EngineName, (video: HTMLVideoElement) => Promise<CreateEngine | string>> = {
  micro: async () => {
    const { createMicroEngine, isMicroSupported } = await import('./micro/index.js');
    return isMicroSupported() ? createMicroEngine : 'no Media Source Extensions with H.264';
  },
  'hls.js': async () => {
    const { createHlsEngine, loadHls } = await import('./hlsjs.js');
    const HlsClass = await loadHls();
    if (!HlsClass) return 'could not be loaded';
    return HlsClass.isSupported() ? (options, events) => createHlsEngine(HlsClass, options, events) : 'no Media Source Extensions';
  },
  native: async (video) => (canPlayNativeHls(video) ? createNativeEngine : 'the browser cannot play HLS itself'),
};

/** The order engines are tried in when the page names none. */
const DEFAULT_CHAIN: readonly EngineName[] = ['hls.js', 'native'];

/**
 * The engines to try, best first. A page's preferred engine goes first; the defaults stay behind it as fallbacks.
 *
 * @param preferred - The engine the page asked for, or null
 * @param skipped - Engines that already failed on this element
 */
export const engineChain = (preferred: EngineName | null, skipped: ReadonlySet<EngineName> = new Set()): EngineName[] =>
  [...new Set([...(preferred ? [preferred] : []), ...DEFAULT_CHAIN])].filter((name) => !skipped.has(name));

/**
 * Creates the first engine in the chain that can run here.
 *
 * @returns The engine and its name, or why none can run
 */
export const createEngine = async (
  chain: readonly EngineName[],
  options: EngineOptions,
  events: EngineEvents,
): Promise<{ name: EngineName; engine: Engine } | { reasons: string[] }> => {
  const reasons: string[] = [];
  for (const name of chain) {
    const create = await ENGINES[name](options.video);
    if (typeof create !== 'string') return { name, engine: create(options, events) };
    reasons.push(`${name}: ${create}`);
  }
  return { reasons };
};
