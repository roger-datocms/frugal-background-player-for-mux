import { ascii, box, concat, u16, u32, zeros } from './mp4.js';
import { UnsupportedStreamError } from './playlist.js';
import { readSpsSize } from './sps.js';

/**
 * Rewraps one MPEG-TS segment (H.264 video) as fragmented MP4 for Media Source Extensions. It moves bytes only; it
 * decodes nothing. Audio is dropped: the element is always muted.
 *
 * A stream that isn't MPEG-TS with H.264 throws {@link UnsupportedStreamError}. Any other surprise throws a plain
 * error: a bug to fix here. The element shows both.
 */

const PACKET = 188;
const TIMESCALE = 90_000;
const STREAM_TYPE_H264 = 0x1b;

/** H.264 parameter sets, carried from segment to segment of one rendition. */
export type ParameterSets = { sps: Uint8Array; pps: Uint8Array[] };

export type Remuxed = {
  /** `ftyp` + `moov`; append it before the first media segment and whenever the rendition changes. */
  init: Uint8Array;
  /** `moof` + `mdat`. */
  media: Uint8Array;
  /** RFC 6381 codec string, such as `avc1.64001f`. */
  codec: string;
  parameterSets: ParameterSets;
};

type Sample = { dts: number; pts: number; units: Uint8Array[]; size: number; isKey: boolean };

/** A 33-bit PES timestamp at `at`. */
const readTimestamp = (bytes: Uint8Array, at: number): number =>
  (bytes[at]! & 0x0e) * 536_870_912 + bytes[at + 1]! * 4_194_304 + (bytes[at + 2]! & 0xfe) * 16_384 + bytes[at + 3]! * 128 + (bytes[at + 4]! >> 1);

/** Splits the transport stream into the H.264 PID's PES packets. */
const videoPesPackets = (ts: Uint8Array): Uint8Array[] => {
  if (ts[0] !== 0x47) throw new UnsupportedStreamError('not MPEG-TS');
  let pmtPid = -1;
  let videoPid = -1;
  const packets: Uint8Array[] = [];
  let parts: Uint8Array[] = [];
  const flush = (): void => {
    if (parts.length) packets.push(concat(parts));
    parts = [];
  };
  for (let at = 0; at + PACKET <= ts.length; at += PACKET) {
    if (ts[at] !== 0x47) throw new Error('lost MPEG-TS sync');
    const isStart = (ts[at + 1]! & 0x40) !== 0;
    const pid = ((ts[at + 1]! & 0x1f) << 8) | ts[at + 2]!;
    const adaptation = ts[at + 3]! >> 4;
    if (!(adaptation & 1)) continue;
    const payload = at + 4 + (adaptation & 2 ? ts[at + 4]! + 1 : 0);
    if (payload >= at + PACKET) continue;
    if (pid === videoPid) {
      if (isStart) flush();
      parts.push(ts.subarray(payload, at + PACKET));
    } else if ((pid === 0 || pid === pmtPid) && isStart) {
      const section = payload + 1 + ts[payload]!;
      const end = Math.min(at + PACKET, section + 3 + (((ts[section + 1]! & 0x0f) << 8) | ts[section + 2]!) - 4);
      if (pid === 0) {
        // The first program that isn't the network information table.
        for (let entry = section + 8; entry + 4 <= end; entry += 4) {
          if (((ts[entry]! << 8) | ts[entry + 1]!) !== 0) {
            pmtPid = ((ts[entry + 2]! & 0x1f) << 8) | ts[entry + 3]!;
            break;
          }
        }
      } else {
        const streamTypes: number[] = [];
        for (let entry = section + 12 + (((ts[section + 10]! & 0x0f) << 8) | ts[section + 11]!); entry + 5 <= end; entry += 5 + (((ts[entry + 3]! & 0x0f) << 8) | ts[entry + 4]!)) {
          streamTypes.push(ts[entry]!);
          if (ts[entry] === STREAM_TYPE_H264 && videoPid < 0) videoPid = ((ts[entry + 1]! & 0x1f) << 8) | ts[entry + 2]!;
        }
        if (videoPid < 0) throw new UnsupportedStreamError(`no H.264 video (stream types ${streamTypes.join(', ')})`);
      }
    }
  }
  flush();
  if (videoPid < 0) throw new Error('no program map table');
  return packets;
};

/** Splits an Annex-B byte stream into NAL units, without start codes or trailing zero bytes. */
const nalUnits = (stream: Uint8Array): { unit: Uint8Array; offset: number }[] => {
  const units: { unit: Uint8Array; offset: number }[] = [];
  let start = -1;
  const push = (end: number): void => {
    let last = end;
    while (last > start && stream[last - 1] === 0) last -= 1;
    if (last > start) units.push({ unit: stream.subarray(start, last), offset: start });
  };
  for (let index = 0; index + 2 < stream.length; index += 1) {
    if (stream[index] === 0 && stream[index + 1] === 0 && stream[index + 2] === 1) {
      if (start >= 0) push(index);
      index += 2;
      start = index + 1;
    }
  }
  if (start >= 0) push(stream.length);
  return units;
};

/**
 * Collects the segment's frames with their timestamps. Mux's PES packets don't line up with frames: one often starts
 * with the tail of the previous frame, and a frame's first bytes can sit at the end of the previous packet. So the
 * elementary stream is cut into frames at its access unit delimiters, and the n-th frame takes the n-th timestamp.
 * Streams without delimiters fall back to cutting where each timestamped packet starts.
 */
const collectSamples = (pesPackets: readonly Uint8Array[]): { samples: Sample[]; sps: Uint8Array | null; pps: Uint8Array[] } => {
  const stamps: { pts: number; dts: number; offset: number }[] = [];
  const payloads: Uint8Array[] = [];
  let length = 0;
  for (const pes of pesPackets) {
    if (pes.length < 9 || pes[0] !== 0 || pes[1] !== 0 || pes[2] !== 1) throw new Error('malformed PES packet');
    const payloadStart = 9 + pes[8]!;
    const flags = pes[7]!;
    if (flags & 0x80) {
      const pts = readTimestamp(pes, 9);
      stamps.push({ pts, dts: flags & 0x40 ? readTimestamp(pes, 14) : pts, offset: length });
    }
    payloads.push(pes.subarray(payloadStart));
    length += pes.length - payloadStart;
  }
  const units = nalUnits(concat(payloads));
  const hasDelimiters = units.some(({ unit }) => (unit[0]! & 0x1f) === 9);
  // Each frame is a list of NAL units; a new frame starts at a delimiter, or at the next timestamped packet.
  const frames: Uint8Array[][] = [];
  let nextStamp = 0;
  for (const { unit, offset } of units) {
    const type = unit[0]! & 0x1f;
    let isNewFrame = false;
    if (hasDelimiters) isNewFrame = type === 9 || !frames.length;
    else {
      while (nextStamp < stamps.length && offset >= stamps[nextStamp]!.offset) {
        nextStamp += 1;
        isNewFrame = true;
      }
      isNewFrame ||= !frames.length;
    }
    if (isNewFrame) frames.push([]);
    frames[frames.length - 1]!.push(unit);
  }
  if (frames.length !== stamps.length) throw new Error(`${frames.length} frames but ${stamps.length} timestamps`);
  let sps: Uint8Array | null = null;
  const pps: Uint8Array[] = [];
  const samples = frames.map((frame, index): Sample => {
    const sample: Sample = { pts: stamps[index]!.pts, dts: stamps[index]!.dts, units: [], size: 0, isKey: false };
    for (const unit of frame) {
      const type = unit[0]! & 0x1f;
      if (type === 7) sps ??= unit;
      else if (type === 8 && !pps.some((known) => known.length === unit.length && known.every((byte, at) => byte === unit[at]))) pps.push(unit);
      // Parameter sets live in the init segment ('avc1'); delimiters and filler data carry nothing.
      if (type === 7 || type === 8 || type === 9 || type === 12) continue;
      if (type === 5) sample.isKey = true;
      sample.units.push(new Uint8Array(u32(unit.length)), unit);
      sample.size += 4 + unit.length;
    }
    return sample;
  });
  if (samples.some((sample) => !sample.size)) throw new Error('frame without picture data');
  return { samples, sps, pps };
};

const MATRIX = [...u32(0x10000), ...zeros(12), ...u32(0x10000), ...zeros(12), ...u32(0x40000000)];

/** `ftyp` + `moov` for one H.264 video track at 90 kHz. */
const initSegment = ({ sps, pps }: ParameterSets, width: number, height: number): Uint8Array => {
  const avcC = box(
    'avcC',
    [1, sps[1]!, sps[2]!, sps[3]!, 0xff, 0xe1, ...u16(sps.length)],
    sps,
    [pps.length],
    ...pps.flatMap((set) => [u16(set.length), set]),
  );
  const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), zeros(4), u16(1), zeros(32), u16(0x18), [0xff, 0xff], avcC);
  const stbl = box('stbl', box('stsd', zeros(4), u32(1), avc1), box('stts', zeros(8)), box('stsc', zeros(8)), box('stsz', zeros(12)), box('stco', zeros(8)));
  const minf = box('minf', box('vmhd', u32(1), zeros(8)), box('dinf', box('dref', zeros(4), u32(1), box('url ', u32(1)))), stbl);
  const mdia = box(
    'mdia',
    box('mdhd', zeros(12), u32(TIMESCALE), zeros(4), u16(0x55c4), zeros(2)),
    box('hdlr', zeros(8), ascii('vide'), zeros(12), ascii('Video'), [0]),
    minf,
  );
  const tkhd = box('tkhd', u32(3), zeros(8), u32(1), zeros(24), MATRIX, u32(width * 0x10000), u32(height * 0x10000));
  const mvhd = box('mvhd', zeros(12), u32(1000), zeros(4), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2));
  return concat([
    box('ftyp', ascii('isom'), u32(1), ascii('isomavc1')),
    box('moov', mvhd, box('trak', tkhd, mdia), box('mvex', box('trex', zeros(4), u32(1), u32(1), zeros(12)))),
  ]);
};

/** `moof` + `mdat`. trun version 1 carries signed composition offsets, so B-frame reordering needs no edit list. */
const mediaSegment = (samples: readonly Sample[], durations: readonly number[], sequence: number, baseDecodeTime: number, compositionShift: number): Uint8Array => {
  const entries = samples.flatMap((sample, index) => [
    ...u32(durations[index]!),
    ...u32(sample.size),
    ...u32(sample.isKey ? 0x02000000 : 0x01010000),
    ...u32(sample.pts - sample.dts - compositionShift),
  ]);
  const mfhd = box('mfhd', zeros(4), u32(sequence));
  const tfhd = box('tfhd', u32(0x020000), u32(1));
  const tfdt = box('tfdt', [1, 0, 0, 0], u32(Math.floor(baseDecodeTime / 2 ** 32)), u32(baseDecodeTime >>> 0));
  // moof header + mfhd + traf header + tfhd + tfdt + trun (header 20 bytes + entries) + the mdat header.
  const dataOffset = 8 + mfhd.length + 8 + tfhd.length + tfdt.length + 20 + entries.length + 8;
  const trun = box('trun', [1, 0, 0x0f, 0x01], u32(samples.length), u32(dataOffset), entries);
  return concat([box('moof', mfhd, box('traf', tfhd, tfdt, trun)), box('mdat', ...samples.flatMap((sample) => sample.units))]);
};

/**
 * Frame durations from decode times. The next segment's first frame is unknown here, so the last frame gets the
 * shortest duration seen: at 23.976 fps durations alternate between 3753 and 3754 ticks, and a one-tick gap before
 * the next segment is harmless where a one-tick overlap can make a browser drop a frame.
 */
const sampleDurations = (samples: readonly Sample[]): number[] => {
  const gaps = samples.slice(1).map((sample, index) => sample.dts - samples[index]!.dts);
  if (gaps.some((gap) => gap <= 0)) throw new Error('decode timestamps out of order');
  return [...gaps, gaps.length ? Math.min(...gaps) : 3753];
};

/**
 * Where the encoder's 90 kHz clock sits on the video's timeline, shared by every segment and rendition of a stream.
 * `originPts` presents at time 0. `decodeShift` keeps decode times non-negative despite B-frame reordering.
 */
export type Timeline = { originPts: number; decodeShift: number };

/**
 * Remuxes one MPEG-TS segment. Segments follow the encoder's own clock, so consecutive segments and renditions join
 * without gaps or overlaps, whatever durations the playlist rounds to.
 *
 * @param ts - The segment's bytes
 * @param segment - Where the playlist puts the segment, in seconds; used only to start the timeline
 * @param size - The rendition's size from the playlist, used only when the SPS can't be read
 * @param sequence - Fragment sequence number
 * @param previous - Parameter sets of this rendition's previous segment, for segments that don't repeat them
 * @param timeline - The stream's timeline from its first remuxed segment; null for that first segment
 */
export const remuxSegment = (
  ts: Uint8Array,
  segment: { start: number },
  size: { width: number; height: number },
  sequence: number,
  previous: ParameterSets | null,
  timeline: Timeline | null,
): Remuxed & { timeline: Timeline } => {
  const { samples, sps, pps } = collectSamples(videoPesPackets(ts));
  const first = samples[0];
  if (!first) throw new Error('segment without video frames');
  if (!first.isKey) throw new Error('segment does not start with a keyframe');
  const parameterSets = sps && pps.length ? { sps, pps } : previous;
  if (!parameterSets) throw new Error('no SPS/PPS');
  // The SPS says the real size; the playlist's is a fallback, and changes neither across a discontinuity.
  const { width, height } = readSpsSize(parameterSets.sps) ?? size;
  if (!width || !height) throw new Error('picture size unknown');
  const firstPts = Math.min(...samples.map((sample) => sample.pts));
  const resolved = timeline ?? { originPts: firstPts - Math.round(segment.start * TIMESCALE), decodeShift: Math.max(0, firstPts - first.dts) };
  const baseDecodeTime = first.dts - resolved.originPts + resolved.decodeShift;
  if (baseDecodeTime < 0 || baseDecodeTime > 2 ** 33) throw new Error('timestamps outside the timeline');
  return {
    init: initSegment(parameterSets, width, height),
    media: mediaSegment(samples, sampleDurations(samples), sequence, baseDecodeTime, resolved.decodeShift),
    codec: `avc1.${[...parameterSets.sps.subarray(1, 4)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`,
    parameterSets,
    timeline: resolved,
  };
};
