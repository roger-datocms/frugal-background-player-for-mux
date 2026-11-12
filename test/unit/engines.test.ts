import { describe, expect, it } from 'vitest';
import { readOptions } from '../../src/options.js';

const attributes = (map: Record<string, string>) => (name: string) => map[name] ?? null;

describe('engine option', () => {
  it('reads the engine attribute, and ignores unknown names', () => {
    expect(readOptions(attributes({ src: '/a.m3u8', engine: 'micro' })).engine).toBe('micro');
    expect(readOptions(attributes({ src: '/a.m3u8', engine: 'hls.js' })).engine).toBe('hls.js');
    expect(readOptions(attributes({ src: '/a.m3u8', engine: 'turbo' })).engine).toBeNull();
    expect(readOptions(attributes({ src: '/a.m3u8' })).engine).toBeNull();
  });
});
