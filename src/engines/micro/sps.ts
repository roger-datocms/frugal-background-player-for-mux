/**
 * Reads the picture size from an H.264 sequence parameter set (ITU-T H.264, 7.3.2.1.1). Only the fields before the
 * size are parsed, plus the cropping window.
 *
 * @param sps - The SPS NAL unit, header byte included
 * @returns The displayed width and height in pixels, or null when the SPS can't be read
 */
export const readSpsSize = (sps: Uint8Array): { width: number; height: number } | null => {
  // Drop emulation prevention bytes: 00 00 03 becomes 00 00.
  const bytes: number[] = [];
  for (let index = 1; index < sps.length; index += 1) {
    if (index >= 3 && sps[index] === 3 && sps[index - 1] === 0 && sps[index - 2] === 0) continue;
    bytes.push(sps[index]!);
  }
  let bit = 0;
  const readBit = (): number => {
    if (bit >> 3 >= bytes.length) throw new RangeError('SPS ends early');
    const value = (bytes[bit >> 3]! >> (7 - (bit & 7))) & 1;
    bit += 1;
    return value;
  };
  const readBits = (count: number): number => {
    let value = 0;
    for (let index = 0; index < count; index += 1) value = value * 2 + readBit();
    return value;
  };
  /** Unsigned Exp-Golomb. */
  const readUe = (): number => {
    let zeros = 0;
    while (readBit() === 0) zeros += 1;
    return 2 ** zeros - 1 + readBits(zeros);
  };
  const readSe = (): number => {
    const value = readUe();
    return value & 1 ? (value + 1) / 2 : -value / 2;
  };
  const skipScalingList = (size: number): void => {
    let last = 8;
    let next = 8;
    for (let index = 0; index < size && next !== 0; index += 1) {
      next = (last + readSe() + 256) % 256;
      last = next === 0 ? last : next;
    }
  };
  try {
    const profile = readBits(8);
    readBits(16); // Constraint flags and level.
    readUe(); // seq_parameter_set_id
    let chromaFormat = 1;
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
      chromaFormat = readUe();
      if (chromaFormat === 3) readBit(); // separate_colour_plane_flag
      readUe(); // bit_depth_luma_minus8
      readUe(); // bit_depth_chroma_minus8
      readBit(); // qpprime_y_zero_transform_bypass_flag
      if (readBit()) {
        for (let index = 0; index < (chromaFormat === 3 ? 12 : 8); index += 1) if (readBit()) skipScalingList(index < 6 ? 16 : 64);
      }
    }
    readUe(); // log2_max_frame_num_minus4
    const pocType = readUe();
    if (pocType === 0) readUe();
    else if (pocType === 1) {
      readBit();
      readSe();
      readSe();
      const cycle = readUe();
      for (let index = 0; index < cycle; index += 1) readSe();
    }
    readUe(); // max_num_ref_frames
    readBit(); // gaps_in_frame_num_value_allowed_flag
    const widthInMacroblocks = readUe() + 1;
    const heightInMapUnits = readUe() + 1;
    const isFrameOnly = readBit();
    if (!isFrameOnly) readBit(); // mb_adaptive_frame_field_flag
    readBit(); // direct_8x8_inference_flag
    let crop = { left: 0, right: 0, top: 0, bottom: 0 };
    if (readBit()) crop = { left: readUe(), right: readUe(), top: readUe(), bottom: readUe() };
    const cropUnitX = chromaFormat === 0 || chromaFormat === 3 ? 1 : 2;
    const cropUnitY = (chromaFormat === 1 ? 2 : 1) * (2 - isFrameOnly);
    return {
      width: widthInMacroblocks * 16 - (crop.left + crop.right) * cropUnitX,
      height: (2 - isFrameOnly) * heightInMapUnits * 16 - (crop.top + crop.bottom) * cropUnitY,
    };
  } catch {
    return null;
  }
};
