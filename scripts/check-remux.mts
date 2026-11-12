// Checks the micro engine's remuxer against real Mux streams: every rendition, every segment of the test videos.
// For each rendition it remuxes all segments and checks that:
// - the size read from the SPS matches the playlist's,
// - the frame count of every segment matches ffprobe's count of the source,
// - no segment overlaps the previous one (gaps are reported: they come from the source, and players skip them),
// - ffmpeg decodes the whole remuxed rendition without one error.
//   npm run check:remux                      the videos in test/videos.ts
//   npm run check:remux -- <playback-id>...  other public playback IDs
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { concat, findBox, readBaseDecodeTime } from '../src/engines/micro/mp4.ts';
import { parseMediaPlaylist, parseMultivariant } from '../src/engines/micro/playlist.ts';
import { remuxSegment, type ParameterSets, type Timeline } from '../src/engines/micro/remux.ts';
import { readSpsSize } from '../src/engines/micro/sps.ts';
import { VIDEOS } from '../test/videos.ts';

const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.values(VIDEOS);
const work = mkdtempSync(join(tmpdir(), 'check-remux-'));
let failures = 0;

const fetchBytes = async (url: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(url)).arrayBuffer());
const frameCount = (file: string): number =>
  Number.parseInt(String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file])), 10);
const trunDurations = (media: Uint8Array): number[] => {
  const trun = findBox(media, ['moof', 'traf', 'trun'])!;
  const view = new DataView(trun.buffer, trun.byteOffset, trun.byteLength);
  return Array.from({ length: view.getUint32(4) }, (_, index) => view.getUint32(12 + index * 16));
};

for (const id of ids) {
  // No max_resolution: every rendition Mux has, 4K included.
  const masterUrl = `https://stream.mux.com/${id}.m3u8`;
  const variants = parseMultivariant(await (await fetch(masterUrl)).text(), masterUrl);
  for (const variant of variants) {
    const label = `${id} ${variant.width}×${variant.height}`;
    const problems: string[] = [];
    const notes: string[] = [];
    const playlist = parseMediaPlaylist(await (await fetch(variant.uri)).text(), variant.uri);
    let parameterSets: ParameterSets | null = null;
    let timeline: Timeline | null = null;
    let nextDecodeTime: number | null = null;
    const parts: Uint8Array[] = [];
    let frames = 0;
    for (const [index, segment] of playlist.segments.entries()) {
      const ts = await fetchBytes(segment.uri);
      const source = join(work, 'segment.ts');
      writeFileSync(source, ts);
      try {
        const remuxed = remuxSegment(ts, segment, variant, index + 1, parameterSets, timeline);
        parameterSets = remuxed.parameterSets;
        timeline = remuxed.timeline;
        if (index === 0) {
          parts.push(remuxed.init);
          const size = readSpsSize(remuxed.parameterSets.sps);
          if (size?.width !== variant.width || size?.height !== variant.height) problems.push(`SPS says ${size?.width}×${size?.height}`);
        }
        parts.push(remuxed.media);
        const durations = trunDurations(remuxed.media);
        frames += durations.length;
        const expected = frameCount(source);
        if (durations.length !== expected) problems.push(`segment ${index}: ${durations.length} frames, source has ${expected}`);
        const decodeTime = readBaseDecodeTime(remuxed.media)!;
        if (nextDecodeTime !== null && decodeTime < nextDecodeTime) problems.push(`segment ${index}: overlaps the previous one by ${nextDecodeTime - decodeTime} ticks`);
        if (nextDecodeTime !== null && decodeTime - nextDecodeTime > 2) notes.push(`segment ${index}: ${((decodeTime - nextDecodeTime) / 90_000).toFixed(3)} s gap in the source`);
        nextDecodeTime = decodeTime + durations.reduce((sum, duration) => sum + duration, 0);
      } catch (error) {
        problems.push(`segment ${index}: ${(error as Error).message}`);
      }
    }
    const output = join(work, 'out.mp4');
    writeFileSync(output, concat(parts));
    const decode = spawnSync('ffmpeg', ['-v', 'error', '-i', output, '-f', 'null', '-']);
    if (decode.status !== 0 || String(decode.stderr).trim()) problems.push(`ffmpeg: ${String(decode.stderr).trim().split('\n').slice(0, 3).join(' | ')}`);
    failures += problems.length ? 1 : 0;
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${label}: ${playlist.segments.length} segments, ${frames} frames${[...problems, ...notes].map((line) => `\n     ${line}`).join('')}`);
  }
}
process.exitCode = failures ? 1 : 0;
