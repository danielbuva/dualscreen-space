/**
 * Test-only builders for Flipbook fixtures: a minimal Flipnote Studio (.ppm)
 * encoder and an uncompressed PNG writer. They produce small original
 * animations (simple shapes drawn here) so the player, timing and audio paths
 * can be exercised without any third-party content. Nothing here ships.
 *
 * Layout follows the public format notes (Flipnote Collective, "PPM format"):
 * header 0x00–0x9F, thumbnail 0xA0–0x69F, animation data from 0x6A0, sound
 * effect flags, a 32-byte sound header, 4-bit IMA ADPCM tracks, then a
 * 0x90-byte signature area left zero (fixtures are unsigned).
 */

export const PPM_W = 256;
export const PPM_H = 192;

/** One frame: two 1-bit layers, each 256×192, 1 = ink. */
export interface FixtureFrame {
  layer1: Uint8Array;
  layer2?: Uint8Array;
}

export interface FixturePpm {
  frames: FixtureFrame[];
  /** Flipnote speed 1–8 (8 = 30 fps, 6 = 12 fps, 4 = 4 fps). */
  speed?: number;
  loop?: boolean;
  /** Mono PCM at 8192 Hz for the background track. */
  bgm?: Int16Array;
  thumbFrame?: number;
}

const PPM_SAMPLE_RATE = 8192;
export const PPM_FRAMERATES = [0.5, 0.5, 1, 2, 4, 6, 12, 20, 30];

const ADPCM_STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173,
  190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
  2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
  18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const ADPCM_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];

function encodeAdpcm(pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(4 + Math.ceil(pcm.length / 2));
  let predictor = 0;
  let index = 0;
  // Header: initial predictor (int16 LE), step index, padding.
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  for (let i = 0; i < pcm.length; i++) {
    const step = ADPCM_STEPS[index];
    let diff = pcm[i] - predictor;
    let nibble = 0;
    if (diff < 0) {
      nibble = 8;
      diff = -diff;
    }
    let delta = step >> 3;
    if (diff >= step) { nibble |= 4; diff -= step; delta += step; }
    if (diff >= step >> 1) { nibble |= 2; diff -= step >> 1; delta += step >> 1; }
    if (diff >= step >> 2) { nibble |= 1; delta += step >> 2; }
    predictor = Math.max(-32768, Math.min(32767, predictor + (nibble & 8 ? -delta : delta)));
    index = Math.max(0, Math.min(88, index + ADPCM_INDEX[nibble]));
    const byte = 4 + (i >> 1);
    out[byte] |= i % 2 === 0 ? nibble : nibble << 4;
  }
  return out;
}

/** A tone of `ms` at `hz`, for checking that sound starts with the picture. */
export function tone(ms: number, hz = 440, gain = 0.35): Int16Array {
  const samples = Math.round(PPM_SAMPLE_RATE * ms / 1000);
  const pcm = new Int16Array(samples);
  for (let i = 0; i < samples; i++) pcm[i] = Math.round(Math.sin(2 * Math.PI * hz * i / PPM_SAMPLE_RATE) * 32767 * gain);
  return pcm;
}

function encodeFrame(frame: FixtureFrame): Uint8Array {
  const parts: number[] = [];
  // Keyframe, white paper, layer 1 in the inverse pen (black), layer 2 in red.
  parts.push(0x80 | 0x01 | (1 << 1) | (2 << 3));
  const layers = [frame.layer1, frame.layer2 ?? new Uint8Array(PPM_W * PPM_H)];
  const lines = layers.map((layer) => {
    const types: number[] = [];
    for (let y = 0; y < PPM_H; y++) {
      let any = 0;
      for (let x = 0; x < PPM_W && !any; x++) any = layer[y * PPM_W + x];
      types.push(any ? 3 : 0);
    }
    return types;
  });
  for (const types of lines) {
    for (let i = 0; i < PPM_H; i += 4) parts.push(types[i] | types[i + 1] << 2 | types[i + 2] << 4 | types[i + 3] << 6);
  }
  layers.forEach((layer, l) => {
    for (let y = 0; y < PPM_H; y++) {
      if (lines[l][y] !== 3) continue;
      for (let x = 0; x < PPM_W; x += 8) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) byte |= (layer[y * PPM_W + x + bit] & 1) << bit;
        parts.push(byte);
      }
    }
  });
  return Uint8Array.from(parts);
}

function utf16(view: DataView, offset: number, text: string, chars: number) {
  for (let i = 0; i < chars; i++) view.setUint16(offset + i * 2, text.charCodeAt(i) || 0, true);
}

export function encodePpm(options: FixturePpm): ArrayBuffer {
  const { frames } = options;
  if (!frames.length || frames.length > 999) throw new Error("frame count");
  const encoded = frames.map(encodeFrame);
  const table = frames.length * 4;
  const framesSize = encoded.reduce((n, f) => n + f.length, 0);
  const frameDataLength = 8 + table + framesSize;
  const bgm = options.bgm?.length ? encodeAdpcm(options.bgm) : new Uint8Array();
  let soundOffset = 0x6a0 + frameDataLength + frames.length;
  soundOffset += (4 - soundOffset % 4) % 4;
  const total = soundOffset + 32 + bgm.length + 0x90;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  bytes.set([0x50, 0x41, 0x52, 0x41]);
  view.setUint32(4, frameDataLength, true);
  view.setUint32(8, bgm.length, true);
  view.setUint16(0x0c, frames.length - 1, true);
  view.setUint16(0x0e, 0x24, true);
  view.setUint16(0x12, options.thumbFrame ?? 0, true);
  for (const offset of [0x14, 0x2a, 0x40]) utf16(view, offset, "Fixture", 11);
  // Author IDs and filenames stay zero: fixtures have no real origin.
  view.setUint32(0x9a, 0, true);
  // Thumbnail area (0xA0–0x69F) left blank; the API serves PNG previews.
  view.setUint16(0x6a0, table, true);
  view.setUint16(0x6a6, options.loop === false ? 0 : 0x02, true);
  let offset = 0;
  encoded.forEach((frame, i) => {
    view.setUint32(0x6a8 + i * 4, offset, true);
    bytes.set(frame, 0x6a8 + table + offset);
    offset += frame.length;
  });
  // Sound effect flags (none) sit between the frames and the sound header.
  view.setUint32(soundOffset, bgm.length, true);
  bytes[soundOffset + 16] = 8 - (options.speed ?? 6);
  bytes[soundOffset + 17] = 8 - (options.speed ?? 6);
  bytes.set(bgm, soundOffset + 32);
  return bytes.buffer;
}

// ---- drawing helpers for original fixture animations ---------------------------------

export function blankLayer() {
  return new Uint8Array(PPM_W * PPM_H);
}

export function disc(layer: Uint8Array, cx: number, cy: number, r: number) {
  for (let y = Math.max(0, cy - r); y <= Math.min(PPM_H - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(PPM_W - 1, cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) layer[y * PPM_W + x] = 1;
    }
  }
}

export function rect(layer: Uint8Array, x0: number, y0: number, w: number, h: number) {
  for (let y = Math.max(0, y0); y < Math.min(PPM_H, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(PPM_W, x0 + w); x++) layer[y * PPM_W + x] = 1;
  }
}

export function line(layer: Uint8Array, x0: number, y0: number, x1: number, y1: number, thick = 2) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= steps; i++) {
    rect(layer, Math.round(x0 + (x1 - x0) * i / steps) - (thick >> 1), Math.round(y0 + (y1 - y0) * i / steps) - (thick >> 1), thick, thick);
  }
}

/** Distinct marks in the corner encode the frame number, so tests can read which frame is shown. */
export function frameMark(layer: Uint8Array, index: number) {
  for (let bit = 0; bit < 8; bit++) if (index >> bit & 1) rect(layer, 4 + bit * 6, 4, 4, 4);
}

// ---- PNG (stored deflate, no compression) ---------------------------------------------

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** RGB pixels (3 bytes each) to a PNG file. */
export function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (1 + width * 3) + 1);
  const blocks: number[] = [0x78, 0x01];
  for (let i = 0; i < raw.length; i += 65535) {
    const part = raw.subarray(i, i + 65535);
    const last = i + 65535 >= raw.length ? 1 : 0;
    blocks.push(last, part.length & 0xff, part.length >> 8, ~part.length & 0xff, (~part.length >> 8) & 0xff, ...part);
  }
  let a = 1, b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const adler = (b << 16 | a) >>> 0;
  blocks.push(adler >>> 24, adler >>> 16 & 0xff, adler >>> 8 & 0xff, adler & 0xff);
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", Uint8Array.from(blocks)), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A 64×48 preview of a frame: 4×4 boxes, black and red ink on white paper. */
export function thumbnailPng(frame: FixtureFrame): Uint8Array {
  const w = 64, h = 48;
  const rgb = new Uint8Array(w * h * 3).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let black = 0, red = 0;
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const i = (y * 4 + dy) * PPM_W + x * 4 + dx;
          black += frame.layer1[i];
          red += frame.layer2?.[i] ?? 0;
        }
      }
      const o = (y * w + x) * 3;
      if (black >= 4) rgb.set([14, 14, 14], o);
      else if (red >= 4) rgb.set([255, 42, 42], o);
      else if (black + red) rgb.set([170, 170, 170], o);
    }
  }
  return encodePng(w, h, rgb);
}
