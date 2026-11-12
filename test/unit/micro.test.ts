import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { concat, findBox, readBaseDecodeTime, readTimescale } from '../../src/engines/micro/mp4.js';
import { parseMediaPlaylist, parseMultivariant, UnsupportedStreamError } from '../../src/engines/micro/playlist.js';
import { remuxSegment, type ParameterSets, type Timeline } from '../../src/engines/micro/remux.js';
import { readSpsSize } from '../../src/engines/micro/sps.js';

const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url));
const hasFixtures = existsSync(join(fixtures, 'loop30/master.m3u8'));
const hasFfmpeg = spawnSync('ffprobe', ['-version']).status === 0;

/** Sample count, durations and flags out of a remuxed `moof`. */
const readTrun = (media: Uint8Array): { count: number; durations: number[]; isFirstSync: boolean } => {
  const trun = findBox(media, ['moof', 'traf', 'trun'])!;
  const view = new DataView(trun.buffer, trun.byteOffset, trun.byteLength);
  const count = view.getUint32(4);
  const durations = Array.from({ length: count }, (_, index) => view.getUint32(12 + index * 16));
  return { count, durations, isFirstSync: view.getUint32(12 + 8) === 0x02000000 };
};

describe('micro engine playlists', () => {
  const base = 'https://stream.example.com/video.m3u8';

  it('keeps the multivariant order and reads sizes, codecs and audio groups', () => {
    const variants = parseMultivariant(
      [
        '#EXTM3U',
        '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS="mp4a.40.2,avc1.64001f",AUDIO="aud"',
        'hd/index.m3u8',
        '#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360,CODECS="avc1.4d401e"',
        'https://cdn.example.com/sd.m3u8',
      ].join('\n'),
      base,
    );
    expect(variants).toEqual([
      { uri: 'https://stream.example.com/hd/index.m3u8', width: 1280, height: 720, bitrate: 2_000_000, codecs: 'mp4a.40.2,avc1.64001f', audioGroup: 'aud' },
      { uri: 'https://cdn.example.com/sd.m3u8', width: 640, height: 360, bitrate: 500_000, codecs: 'avc1.4d401e', audioGroup: null },
    ]);
  });

  it('treats a media playlist given directly as one variant of unknown size', () => {
    expect(parseMultivariant('#EXTM3U\n#EXTINF:5,\na.ts\n#EXT-X-ENDLIST', base)).toEqual([{ uri: base, width: 0, height: 0, bitrate: 0, codecs: '', audioGroup: null }]);
  });

  it('numbers the timelines that discontinuities start', () => {
    const playlist = parseMediaPlaylist('#EXTM3U\n#EXTINF:5,\na.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:5,\nb.ts\n#EXTINF:5,\nc.ts\n#EXT-X-ENDLIST', base);
    expect(playlist.segments.map(({ discontinuity }) => discontinuity)).toEqual([0, 1, 1]);
  });

  it('places segments on the timeline and resolves the init segment', () => {
    const playlist = parseMediaPlaylist('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:5.005,\ns0.m4s\n#EXTINF:4.5,\ns1.m4s\n#EXT-X-ENDLIST', base);
    expect(playlist.initUri).toBe('https://stream.example.com/init.mp4');
    expect(playlist.segments.map(({ start, duration }) => [start, duration])).toEqual([
      [0, 5.005],
      [5.005, 4.5],
    ]);
    expect(playlist.duration).toBeCloseTo(9.505);
  });

  it('rejects what the engine doesn\'t support: live streams, encryption, byte ranges', () => {
    const reject = (body: string) => () => parseMediaPlaylist(`#EXTM3U\n${body}`, base);
    expect(reject('#EXTINF:5,\na.ts')).toThrow(UnsupportedStreamError);
    expect(reject('#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:5,\na.ts\n#EXT-X-ENDLIST')).toThrow(UnsupportedStreamError);
    expect(reject('#EXT-X-BYTERANGE:100@0\n#EXTINF:5,\na.ts\n#EXT-X-ENDLIST')).toThrow(UnsupportedStreamError);
    expect(() => parseMediaPlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:5,\na.ts\n#EXT-X-ENDLIST', base)).not.toThrow();
  });
});

describe('micro engine remuxer', () => {
  it('refuses data that is not MPEG-TS', () => {
    expect(() => remuxSegment(new Uint8Array(376), { start: 0 }, { width: 640, height: 360 }, 1, null, null)).toThrow(UnsupportedStreamError);
  });

  /** Every rendition of the TS fixtures, segment by segment. */
  const renditions = hasFixtures
    ? ['loop30/v0', 'loop30/v1', 'loop30/v2', 'portrait10/v0', 'portrait10/v1', 'short3/v0'].filter((path) => existsSync(join(fixtures, path, 'index.m3u8')))
    : [];

  it.runIf(hasFixtures).each(renditions)('remuxes %s onto the playlist timeline, frame for frame', (path) => {
    const master = readFileSync(join(fixtures, path.split('/')[0]!, 'master.m3u8'), 'utf8');
    const variant = parseMultivariant(master, 'http://test/master.m3u8').find((candidate) => candidate.uri.endsWith(`${path.split('/')[1]}/index.m3u8`))!;
    const playlist = parseMediaPlaylist(readFileSync(join(fixtures, path, 'index.m3u8'), 'utf8'), 'http://test/index.m3u8');
    let parameterSets: ParameterSets | null = null;
    let timeline: Timeline | null = null;
    let nextDecodeTime: number | null = null;
    const parts: Uint8Array[] = [];
    playlist.segments.forEach((segment, index) => {
      const ts = new Uint8Array(readFileSync(join(fixtures, path, `seg${index}.ts`)));
      const remuxed = remuxSegment(ts, segment, variant, index + 1, parameterSets, timeline);
      parameterSets = remuxed.parameterSets;
      timeline = remuxed.timeline;
      if (index === 0) {
        parts.push(remuxed.init);
        expect(readTimescale(remuxed.init)).toBe(90_000);
        // The codec string and the size come from the SPS; the playlist names the same ones.
        expect(variant.codecs).toContain(remuxed.codec);
        expect(readSpsSize(remuxed.parameterSets.sps)).toEqual({ width: variant.width, height: variant.height });
      }
      parts.push(remuxed.media);
      const { count, durations, isFirstSync } = readTrun(remuxed.media);
      // Each segment's decode time picks up exactly where the previous one ended: no gap, no overlap.
      const decodeTime = readBaseDecodeTime(remuxed.media)!;
      if (nextDecodeTime !== null) expect(decodeTime).toBe(nextDecodeTime);
      nextDecodeTime = decodeTime + durations.reduce((sum, duration) => sum + duration, 0);
      expect(isFirstSync).toBe(true);
      expect(count).toBeGreaterThan(0);
      // The segment's frames fill its playlist duration, to within one frame.
      const span = durations.reduce((sum, duration) => sum + duration, 0) / 90_000;
      expect(Math.abs(span - segment.duration)).toBeLessThan(durations[0]! / 90_000 + 0.001);
      if (hasFfmpeg) {
        const frames = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', join(fixtures, path, `seg${index}.ts`)]);
        // ffprobe repeats the stream under its program; the first number is the stream's.
        expect(count).toBe(Number.parseInt(String(frames), 10));
      }
    });
    if (!hasFfmpeg) return;
    // ffmpeg decodes the whole remuxed rendition without a single error.
    const file = join(mkdtempSync(join(tmpdir(), 'micro-remux-')), 'out.mp4');
    writeFileSync(file, concat(parts));
    const decode = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-']);
    expect(String(decode.stderr)).toBe('');
    expect(decode.status).toBe(0);
  });
});
