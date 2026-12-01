import { describe, expect, it, vi } from 'vitest';
import { bufferedAhead, isFullyBuffered, type Ranges } from '../../src/buffer.js';
import { retryDelay } from '../../src/engines/policy.js';
import { MUX_TIERS, parseTier, posterUrl, streamUrl, tierForSize, type Source } from '../../src/mux.js';
import { parseAspectRatio, parseMargin, readOptions } from '../../src/options.js';
import { loopMegabytes, parsePlaylistRenditions, pickCapIndex, requiredWidth } from '../../src/sizing.js';

const ranges = (...pairs: [number, number][]): Ranges => ({ length: pairs.length, start: (i) => pairs[i]![0], end: (i) => pairs[i]![1] });
const mux: Source = { kind: 'mux', playbackId: 'abc123', domain: 'mux.com', clipStart: null, clipEnd: null };
const attributes = (map: Record<string, string>) => (name: string) => map[name] ?? null;

describe('mux', () => {
  it('accepts only tiers Mux accepts', () => {
    expect(MUX_TIERS.map((tier) => parseTier(`${tier}p`))).toEqual([...MUX_TIERS]);
    expect(parseTier('720')).toBe(720);
    expect(parseTier('300p')).toBeNull();
    expect(parseTier('none')).toBeNull();
    expect(parseTier(null)).toBeNull();
  });

  it('names tiers after the shorter side, as Mux does', () => {
    expect(tierForSize(1920, 1080)).toBe(1080);
    expect(tierForSize(1656, 1080)).toBe(1080);
    expect(tierForSize(466, 624)).toBe(480);
    expect(tierForSize(598, 646)).toBe(720);
    expect(tierForSize(270, 362)).toBe(270);
    expect(tierForSize(7680, 4320)).toBe(2160);
  });

  it('builds stream URLs', () => {
    expect(streamUrl(mux, null)).toBe('https://stream.mux.com/abc123.m3u8');
    expect(streamUrl(mux, 720)).toBe('https://stream.mux.com/abc123.m3u8?max_resolution=720p');
    expect(streamUrl({ ...mux, domain: 'media.example.com', clipStart: 5, clipEnd: 20 }, 1080)).toBe(
      'https://stream.media.example.com/abc123.m3u8?max_resolution=1080p&asset_start_time=5&asset_end_time=20',
    );
    expect(streamUrl({ kind: 'url', url: '/video/master.m3u8' }, 720)).toBe('/video/master.m3u8');
  });

  it('builds poster URLs at the first frame of the clip, sized in 160 px steps', () => {
    expect(posterUrl(mux, 640, 1)).toBe('https://image.mux.com/abc123/thumbnail.webp?time=0&width=640');
    expect(posterUrl(mux, 684, 2)).toBe('https://image.mux.com/abc123/thumbnail.webp?time=0&width=1440');
    expect(posterUrl(mux, 3000, 2)).toContain('width=1920');
    expect(posterUrl(mux, 10, 1)).toContain('width=320');
    expect(posterUrl({ ...mux, clipStart: 12.5 }, 640, 1)).toContain('time=12.5');
    expect(posterUrl({ kind: 'url', url: '/video/master.m3u8' }, 640, 1)).toBeNull();
  });
});

describe('sizing', () => {
  const ladder = [
    { width: 480, height: 270, bitrate: 650_000 },
    { width: 854, height: 480, bitrate: 1_200_000 },
    { width: 1280, height: 720, bitrate: 2_500_000 },
    { width: 1920, height: 1080, bitrate: 5_000_000 },
  ];

  it('needs the wider of the two cover requirements', () => {
    expect(requiredWidth({ width: 640, height: 360 }, 16 / 9, 1)).toBe(640);
    expect(requiredWidth({ width: 640, height: 360 }, 16 / 9, 2)).toBe(1280);
    // A tall box crops the sides: the video must be as tall as the box.
    expect(requiredWidth({ width: 300, height: 900 }, 16 / 9, 1)).toBe(1600);
    // A portrait video in a wide box must be as wide as the box.
    expect(requiredWidth({ width: 640, height: 360 }, 9 / 16, 1)).toBe(640);
  });

  it('picks the smallest rendition that fills the box, with a 15% tolerance', () => {
    expect(pickCapIndex(ladder, 320, null)).toBe(0);
    expect(pickCapIndex(ladder, 480, null)).toBe(0);
    expect(pickCapIndex(ladder, 600, null)).toBe(1);
    // 1368 px needed (684 px card on a 2× screen): 1280 is within tolerance, so no 1080p.
    expect(pickCapIndex(ladder, 1368, null)).toBe(2);
    expect(pickCapIndex(ladder, 1600, null)).toBe(3);
    expect(pickCapIndex(ladder, 5000, null)).toBe(3);
  });

  it('respects the maximum tier', () => {
    expect(pickCapIndex(ladder, 5000, 720)).toBe(2);
    expect(pickCapIndex(ladder, 5000, 270)).toBe(0);
    // Nothing is allowed: fall back to the lowest rendition.
    expect(pickCapIndex([ladder[2]!, ladder[3]!], 5000, 480)).toBe(0);
    expect(pickCapIndex([], 5000, 480)).toBe(0);
  });

  it('allows every rendition when sizes are unknown', () => {
    expect(pickCapIndex([{ width: 0, height: 0, bitrate: 1 }, { width: 0, height: 0, bitrate: 2 }], 100, null)).toBe(1);
  });

  it('estimates loop size', () => {
    expect(loopMegabytes(60, 4_000_000)).toBe(30);
    expect(loopMegabytes(10, 800_000)).toBe(1);
  });

  it('parses a multivariant playlist, lowest bitrate first', () => {
    const playlist = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=4012800,AVERAGE-BANDWIDTH=4012800,CODECS="mp4a.40.2,avc1.640020",RESOLUTION=1280x720,CLOSED-CAPTIONS=NONE
https://example.com/720.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=985600,AVERAGE-BANDWIDTH=985600,CODECS="mp4a.40.2,avc1.64001e",RESOLUTION=480x270
https://example.com/270.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"
https://example.com/audio.m3u8`;
    expect(parsePlaylistRenditions(playlist)).toEqual([
      { width: 0, height: 0, bitrate: 128000 },
      { width: 480, height: 270, bitrate: 985600 },
      { width: 1280, height: 720, bitrate: 4012800 },
    ]);
    expect(parsePlaylistRenditions('not a playlist')).toEqual([]);
  });
});

describe('buffer', () => {
  it('measures what is buffered ahead, across small holes', () => {
    expect(bufferedAhead(ranges(), 0)).toBe(0);
    expect(bufferedAhead(ranges([0, 10]), 4)).toBe(6);
    expect(bufferedAhead(ranges([0.08, 5]), 0)).toBe(5);
    expect(bufferedAhead(ranges([0, 5], [5.1, 10]), 1)).toBe(9);
    expect(bufferedAhead(ranges([0, 5], [8, 10]), 1)).toBe(4);
    expect(bufferedAhead(ranges([20, 30]), 5)).toBe(0);
  });

  it('knows when a loop is complete', () => {
    expect(isFullyBuffered(ranges([0.08, 30]), 30)).toBe(true);
    expect(isFullyBuffered(ranges([0, 15], [15.05, 29.9]), 30)).toBe(true);
    expect(isFullyBuffered(ranges([0, 25]), 30)).toBe(false);
    expect(isFullyBuffered(ranges([5, 30]), 30)).toBe(false);
    expect(isFullyBuffered(ranges([0, 30]), Number.NaN)).toBe(false);
    expect(isFullyBuffered(ranges([0, 30]), Number.POSITIVE_INFINITY)).toBe(false);
    // Nothing buffered is never complete, however short the media.
    expect(isFullyBuffered(ranges(), 0.2)).toBe(false);
  });
});

describe('options', () => {
  it('applies defaults', () => {
    expect(readOptions(attributes({ 'playback-id': 'abc' }))).toMatchObject({
      source: { kind: 'mux', playbackId: 'abc', domain: 'mux.com', clipStart: null, clipEnd: null },
      isPriority: false,
      preload: 'segment',
      mountMargin: '200%',
      unloadMargin: null,
      playThreshold: 0.5,
      bufferSeconds: 10,
      maxTier: 2160,
      maxLoopMegabytes: 128,
      isLooping: true,
      isPausedByUser: false,
      shouldRespectReducedMotion: false,
      shouldRespectSaveData: false,
      isErrorMessageHidden: false,
    });
    expect(readOptions(attributes({})).source).toBeNull();
    // iPhones let a player hold about 75 MB, so loops are kept up to 64 MB there.
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15' });
    expect(readOptions(attributes({ src: '/a.m3u8' })).maxLoopMegabytes).toBe(64);
    expect(readOptions(attributes({ src: '/a.m3u8', 'max-loop-memory': '100' })).maxLoopMegabytes).toBe(100);
    vi.unstubAllGlobals();
    expect(readOptions(attributes({ src: ' /a.m3u8 ' })).source).toEqual({ kind: 'url', url: '/a.m3u8' });
  });

  it('reads boolean attributes, treating "false" as absent', () => {
    expect(readOptions(attributes({ src: '/a.m3u8', 'respect-reduced-motion': '', 'respect-save-data': '', 'hide-error-message': '' }))).toMatchObject({
      shouldRespectReducedMotion: true,
      shouldRespectSaveData: true,
      isErrorMessageHidden: true,
    });
    expect(readOptions(attributes({ src: '/a.m3u8', paused: '', priority: 'priority', 'no-loop': 'true', debug: '' }))).toMatchObject({
      isPausedByUser: true,
      isPriority: true,
      isLooping: false,
      isDebug: true,
    });
    expect(readOptions(attributes({ src: '/a.m3u8', paused: 'false', priority: 'FALSE', 'no-loop': ' false ' }))).toMatchObject({
      isPausedByUser: false,
      isPriority: false,
      isLooping: true,
    });
  });

  it('prefers a playback ID over src', () => {
    expect(readOptions(attributes({ 'playback-id': 'abc', src: '/a.m3u8' })).source).toMatchObject({ kind: 'mux' });
  });

  it('takes only a bare hostname as custom-domain, so the requests can go to no other host', () => {
    expect(readOptions(attributes({ 'playback-id': 'a', 'custom-domain': ' video.example.com ' })).source).toMatchObject({ domain: 'video.example.com' });
    for (const domain of ['x@evil.example', 'evil.example/path?', 'evil.example#', 'a b', '']) {
      expect(readOptions(attributes({ 'playback-id': 'a', 'custom-domain': domain })).source).toMatchObject({ domain: 'mux.com' });
    }
  });

  it('reads clips, ignoring an end before the start', () => {
    expect(readOptions(attributes({ 'playback-id': 'a', 'clip-start': '5', 'clip-end': '20' })).source).toMatchObject({ clipStart: 5, clipEnd: 20 });
    expect(readOptions(attributes({ 'playback-id': 'a', 'clip-start': '5', 'clip-end': '3' })).source).toMatchObject({ clipStart: 5, clipEnd: null });
    expect(readOptions(attributes({ 'playback-id': 'a', 'clip-end': 'soon' })).source).toMatchObject({ clipEnd: null });
    expect(readOptions(attributes({ 'playback-id': 'a', 'clip-start': '-4' })).source).toMatchObject({ clipStart: null });
  });

  it('falls back on invalid numbers', () => {
    const options = readOptions(attributes({ src: '/a.m3u8', buffer: 'lots', 'play-threshold': '7', 'max-resolution': '300p', 'max-loop-memory': '-1' }));
    expect(options).toMatchObject({ bufferSeconds: 10, playThreshold: 1, maxTier: 2160, maxLoopMegabytes: 128 });
    expect(readOptions(attributes({ src: '/a.m3u8', 'max-resolution': 'none' })).maxTier).toBe(2160);
    expect(readOptions(attributes({ src: '/a.m3u8', 'max-resolution': '1080p' })).maxTier).toBe(1080);
    expect(readOptions(attributes({ src: '/a.m3u8', 'max-resolution': '480p', buffer: '4', 'play-threshold': '0.25' }))).toMatchObject({
      maxTier: 480,
      bufferSeconds: 4,
      playThreshold: 0.25,
    });
  });

  it('normalizes margins and keeps the unload margin outside the mount margin', () => {
    expect(parseMargin('2', '200%')).toBe('200%');
    expect(parseMargin('1.5', '200%')).toBe('150%');
    expect(parseMargin('150%', '200%')).toBe('150%');
    expect(parseMargin('600px', '200%')).toBe('600px');
    expect(parseMargin('calc(1px)', '200%')).toBe('200%');
    expect(parseMargin('-50%', '200%')).toBe('200%');
    expect(parseMargin(null, '200%')).toBe('200%');
    expect(readOptions(attributes({ src: '/a.m3u8', 'mount-margin': '400%' }))).toMatchObject({ mountMargin: '400%', unloadMargin: null });
    expect(readOptions(attributes({ src: '/a.m3u8', 'unload-margin': '300%' }))).toMatchObject({ unloadMargin: '300%' });
    expect(readOptions(attributes({ src: '/a.m3u8', 'mount-margin': '400%', 'unload-margin': '300%' }))).toMatchObject({ mountMargin: '400%', unloadMargin: '500%' });
    expect(readOptions(attributes({ src: '/a.m3u8', 'mount-margin': '800px', 'unload-margin': '500px' }))).toMatchObject({ mountMargin: '800px', unloadMargin: '1800px' });
    expect(readOptions(attributes({ src: '/a.m3u8', 'mount-margin': '100%', 'unload-margin': '150%' }))).toMatchObject({ mountMargin: '100%', unloadMargin: '150%' });
  });

  it('parses aspect ratios', () => {
    expect(parseAspectRatio('16/9')).toEqual({ width: 16, height: 9 });
    expect(parseAspectRatio('16 / 9')).toEqual({ width: 16, height: 9 });
    expect(parseAspectRatio('16:9')).toBeNull();
    expect(parseAspectRatio('1.5')).toEqual({ width: 1.5, height: 1 });
    expect(parseAspectRatio('wide')).toBeNull();
    expect(parseAspectRatio('16/0')).toBeNull();
    expect(parseAspectRatio(null)).toBeNull();
  });
});

describe('retryDelay', () => {
  it('never retries a 4xx, except the ones that pass', () => {
    expect([400, 401, 403, 404, 410].map((status) => retryDelay(status, 0, true))).toEqual([null, null, null, null, null]);
    expect([408, 429, 500, 503].every((status) => retryDelay(status, 0, false) === 2000)).toBe(true);
  });

  it('gives up sooner before any media arrived than during an outage', () => {
    const delays = (hasMedia: boolean) => Array.from({ length: 7 }, (_, attempt) => retryDelay(0, attempt, hasMedia));
    expect(delays(false)).toEqual([2000, 6000, null, null, null, null, null]);
    expect(delays(true)).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, null]);
  });

  it('waits about five minutes for a video Mux is still preparing', () => {
    const delays = Array.from({ length: 7 }, (_, attempt) => retryDelay(412, attempt, false));
    expect(delays).toEqual([5000, 60_000, 60_000, 60_000, 60_000, 60_000, null]);
  });
});
