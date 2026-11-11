import { ascii, box, concat, u16, u32, zeros } from './mp4.js';
import { UnsupportedStreamError } from './playlist.js';

/**
 * Rewraps one MPEG-TS segment (H.264 video) as fragmented MP4 for Media Source Extensions. It moves bytes only; it
 * decodes nothing. Audio is dropped: the element is always muted.
 *
 * Anything outside the shape this handles throws {@link UnsupportedStreamError}, so the element falls back to hls.js
 * instead of showing broken video.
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

type Sample = { dts: number; pts: number; units: Uint8Array[]; size: number; isKey: boolean; auds: number };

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
    if (ts[at] !== 0x47) throw new UnsupportedStreamError('lost MPEG-TS sync');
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
  if (videoPid < 0) throw new UnsupportedStreamError('no program map table');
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
 * Collects the segment's frames. Mux's PES packets don't line up with frames: one often starts with the tail of the
 * previous frame's slice. So the whole elementary stream is split into NAL units, and each unit belongs to the PES
 * its start code lies in. A PES without a timestamp continues the previous one.
 */
const collectSamples = (pesPackets: readonly Uint8Array[]): { samples: Sample[]; sps: Uint8Array | null; pps: Uint8Array[] } => {
  const samples: Sample[] = [];
  const starts: number[] = [];
  const payloads: Uint8Array[] = [];
  let length = 0;
  for (const pes of pesPackets) {
    if (pes.length < 9 || pes[0] !== 0 || pes[1] !== 0 || pes[2] !== 1) throw new UnsupportedStreamError('malformed PES packet');
    const payloadStart = 9 + pes[8]!;
    const flags = pes[7]!;
    if (flags & 0x80) {
      const pts = readTimestamp(pes, 9);
      samples.push({ pts, dts: flags & 0x40 ? readTimestamp(pes, 14) : pts, units: [], size: 0, isKey: false, auds: 0 });
      starts.push(length);
    }
    payloads.push(pes.subarray(payloadStart));
    length += pes.length - payloadStart;
  }
  let sps: Uint8Array | null = null;
  const pps: Uint8Array[] = [];
  let owner = -1;
  for (const { unit, offset } of nalUnits(concat(payloads))) {
    while (owner + 1 < starts.length && offset >= starts[owner + 1]!) owner += 1;
    const type = unit[0]! & 0x1f;
    if (type === 7) sps ??= unit;
    else if (type === 8) {
      if (!pps.some((known) => known.length === unit.length && known.every((byte, index) => byte === unit[index]))) pps.push(unit);
    }
    const sample = samples[owner];
    if (!sample) continue;
    if (type === 9) sample.auds += 1;
    // Parameter sets live in the init segment ('avc1'); access unit delimiters and filler data carry nothing.
    if (type === 7 || type === 8 || type === 9 || type === 12) continue;
    if (type === 5) sample.isKey = true;
    sample.units.push(new Uint8Array(u32(unit.length)), unit);
    sample.size += 4 + unit.length;
  }
  return { samples: samples.filter((sample) => sample.size > 0), sps, pps };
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

/** Frame durations from decode times; the last one from where the segment ends. */
const sampleDurations = (samples: readonly Sample[], endDts: number): number[] => {
  const gaps = samples.slice(1).map((sample, index) => sample.dts - samples[index]!.dts);
  if (gaps.some((gap) => gap <= 0)) throw new UnsupportedStreamError('decode timestamps out of order');
  const typical = [...gaps].sort((a, b) => a - b)[gaps.length >> 1] ?? 3754;
  const last = Math.round(endDts - samples[samples.length - 1]!.dts);
  return [...gaps, last > 0 && last < typical * 3 ? last : typical];
};

/**
 * Remuxes one MPEG-TS segment.
 *
 * @param ts - The segment's bytes
 * @param segment - Where the segment sits on the playlist's timeline, in seconds; the first frame lands at `start`
 * @param size - The rendition's size from the playlist, for the track header
 * @param sequence - Fragment sequence number
 * @param previous - Parameter sets of this rendition's previous segment, for segments that don't repeat them
 */
export const remuxSegment = (
  ts: Uint8Array,
  segment: { start: number; duration: number },
  size: { width: number; height: number },
  sequence: number,
  previous: ParameterSets | null,
): Remuxed => {
  const { samples, sps, pps } = collectSamples(videoPesPackets(ts));
  const first = samples[0];
  if (!first) throw new UnsupportedStreamError('segment without video frames');
  if (!first.isKey) throw new UnsupportedStreamError('segment does not start with a keyframe');
  if (samples.some((sample) => sample.auds > 1)) throw new UnsupportedStreamError('several frames in one PES packet');
  const parameterSets = sps && pps.length ? { sps, pps } : previous;
  if (!parameterSets) throw new UnsupportedStreamError('no SPS/PPS');
  if (!size.width || !size.height) throw new UnsupportedStreamError('rendition size unknown');
  const firstPts = Math.min(...samples.map((sample) => sample.pts));
  const durations = sampleDurations(samples, first.dts + segment.duration * TIMESCALE);
  const { sps: activeSps } = parameterSets;
  return {
    init: initSegment(parameterSets, size.width, size.height),
    // The earliest presented frame lands exactly on the segment's start, whatever timestamps the encoder used.
    media: mediaSegment(samples, durations, sequence, Math.round(segment.start * TIMESCALE), firstPts - first.dts),
    codec: `avc1.${[...activeSps.subarray(1, 4)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`,
    parameterSets,
  };
};
