import { describe, expect, it } from 'vitest';
import { engineChain } from '../../src/engines/index.js';
import { readOptions } from '../../src/options.js';

const attributes = (map: Record<string, string>) => (name: string) => map[name] ?? null;

describe('engine chain', () => {
  it('uses hls.js, then native HLS, by default', () => {
    expect(engineChain(null)).toEqual(['hls.js', 'native']);
  });

  it('tries the preferred engine first and keeps the defaults behind it', () => {
    expect(engineChain('micro')).toEqual(['micro', 'hls.js', 'native']);
    expect(engineChain('native')).toEqual(['native', 'hls.js']);
  });

  it('leaves out engines that already failed on this element', () => {
    expect(engineChain('micro', new Set(['micro']))).toEqual(['hls.js', 'native']);
    expect(engineChain('micro', new Set(['micro', 'hls.js']))).toEqual(['native']);
  });

  it('reads the engine attribute, and ignores unknown names', () => {
    expect(readOptions(attributes({ src: '/a.m3u8', engine: 'micro' })).engine).toBe('micro');
    expect(readOptions(attributes({ src: '/a.m3u8', engine: 'turbo' })).engine).toBeNull();
    expect(readOptions(attributes({ src: '/a.m3u8' })).engine).toBeNull();
  });
});
