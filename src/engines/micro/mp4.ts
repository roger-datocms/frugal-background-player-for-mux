/** Minimal ISO BMFF (MP4) box writing and reading: just what fragmented MP4 for MSE needs. */

export const u32 = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
export const u16 = (value: number): number[] => [(value >>> 8) & 255, value & 255];
export const zeros = (count: number): number[] => new Array<number>(count).fill(0);
export const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

/** Concatenates byte arrays. */
export const concat = (parts: readonly (Uint8Array | readonly number[])[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** Writes one box: a 32-bit size, a four-character type, then the payload. */
export const box = (type: string, ...payload: (Uint8Array | readonly number[])[]): Uint8Array => {
  const body = concat(payload);
  return concat([u32(body.length + 8), ascii(type), body]);
};

/**
 * Finds the payload of the first box at a path, such as `['moov', 'trak', 'mdia', 'mdhd']`. Container boxes are
 * entered by their header only, which covers the boxes this engine reads.
 *
 * @returns The payload, or null when the path doesn't exist
 */
export const findBox = (data: Uint8Array, path: readonly string[]): Uint8Array | null => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 0;
  while (at + 8 <= data.length) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1 && at + 16 <= data.length) {
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = data.length - at;
    }
    if (size < header || at + size > data.length) return null;
    const type = String.fromCharCode(...data.subarray(at + 4, at + 8));
    if (type === path[0]) {
      const payload = data.subarray(at + header, at + size);
      return path.length === 1 ? payload : findBox(payload, path.slice(1));
    }
    at += size;
  }
  return null;
};

/** The video track's timescale from an fMP4 init segment (`mdhd`), or null. */
export const readTimescale = (init: Uint8Array): number | null => {
  const mdhd = findBox(init, ['moov', 'trak', 'mdia', 'mdhd']);
  if (!mdhd) return null;
  const view = new DataView(mdhd.buffer, mdhd.byteOffset, mdhd.byteLength);
  // Version 1 uses 64-bit creation and modification times.
  return view.getUint32(mdhd[0] === 1 ? 20 : 12) || null;
};

/** The first fragment's decode time from an fMP4 media segment (`tfdt`), in timescale units, or null. */
export const readBaseDecodeTime = (segment: Uint8Array): number | null => {
  const tfdt = findBox(segment, ['moof', 'traf', 'tfdt']);
  if (!tfdt) return null;
  const view = new DataView(tfdt.buffer, tfdt.byteOffset, tfdt.byteLength);
  return tfdt[0] === 1 ? Number(view.getBigUint64(4)) : view.getUint32(4);
};
