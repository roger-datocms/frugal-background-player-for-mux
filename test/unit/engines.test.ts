import { describe, expect, it } from 'vitest';
import { mp4Urls } from '../../src/engines/mp4.js';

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
