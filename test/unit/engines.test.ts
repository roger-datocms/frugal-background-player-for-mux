import { describe, expect, it } from 'vitest';
import { createEngine, type EngineEvents, type EngineOptions } from '../../src/engines/index.js';
import { mp4Urls } from '../../src/engines/mp4.js';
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

describe('mp4Urls', () => {
  const mux = { kind: 'mux' as const, playbackId: 'abc', domain: 'mux.com', clipStart: null, clipEnd: null };
  const file = (name: string) => `https://stream.mux.com/abc/${name}.mp4`;

  it('starts at the smallest file that fills the box, then steps down', () => {
    expect(mp4Urls(mux, { width: 640, height: 360 }, 1, null)).toEqual([file('medium'), file('low')]);
    expect(mp4Urls(mux, { width: 1440, height: 810 }, 2, null)).toEqual([file('high'), file('medium'), file('low')]);
    expect(mp4Urls(mux, { width: 300, height: 200 }, 1, null)).toEqual([file('low')]);
  });

  it('honors max-resolution, and keeps low below it', () => {
    expect(mp4Urls(mux, { width: 1920, height: 1080 }, 1, 720)).toEqual([file('medium'), file('low')]);
    expect(mp4Urls(mux, { width: 1920, height: 1080 }, 1, 270)).toEqual([file('low')]);
  });

  it('has nothing for HLS URLs and clips', () => {
    expect(mp4Urls({ kind: 'url', url: '/a.m3u8' }, { width: 640, height: 360 }, 1, null)).toEqual([]);
    expect(mp4Urls({ ...mux, clipStart: 2 }, { width: 640, height: 360 }, 1, null)).toEqual([]);
  });
});

describe('micro engine import', () => {
  it('is missing until the page imports it', async () => {
    const create = () => createEngine('micro', {} as EngineOptions, {} as EngineEvents);
    expect(await create()).toEqual({ reason: expect.stringContaining('the micro engine is not imported') });
    await import('../../src/micro.js');
    // Node has no Media Source Extensions: the engine is found, and says so.
    expect(await create()).toEqual({ reason: expect.stringContaining('no Media Source Extensions') });
  });
});
