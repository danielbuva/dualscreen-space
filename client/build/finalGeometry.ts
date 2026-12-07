import { brotliCompressSync, constants } from "node:zlib";
import { decodeIndex, faceNormals, linearUvBits, packGeometryAsset, unitZBits, unpackGeometryAsset, type FloatAxis, type IndexCoding, type NormalCoding, type UvCoding } from "../src/hardware/models/geometryAsset";

export function packFinalGeometry(model: string, shapes: Record<string, unknown>) {
  const asset = packGeometryAsset(predictAttributes(shapes), compactFloatAttribute);
  const original = packGeometryAsset(shapes);
  const restored = packGeometryAsset(unpackGeometryAsset(asset.buffer));
  if (Buffer.compare(original, restored) !== 0) throw new Error(`Final geometry lost precision for ${model}`);
  return asset;
}

// A hand-shaped shell often repeats a height, texture coordinate or normal
// component across many triangles, even when their complete vertices differ.
export function compactFloatAttribute(array: Float32Array, components: number) {
  if (array.length < 300 || components < 1 || components > 4) return;
  const words = new Uint32Array(array.buffer, array.byteOffset, array.length);
  const axes = Array.from({ length: components }, (_, component) => {
    const axis = new Uint32Array(words.length / components);
    for (let i = 0; i < axis.length; i++) axis[i] = words[i * components + component];
    return encodeAxis(axis);
  });
  if (axes.every(axis => axis instanceof Uint32Array)) return;
  const encoded = { $float32Axes: axes };
  if (compressedSize(encoded) < compressedSize({ original: ["", array, components] })) return encoded;
}

// Cold decode cost per stored element, measured on the reference desktop in
// Chromium, WebKit and Node workers, rounded up.
const DECODE_NS = { index: 10, normal: 26, uv: 13 } as const;
// A coding must save more transfer time on a 25 Mbps link than it costs to decode.
const BYTES_PER_NS = 25e6 / 8 / 1e9;
const worthDecoding = (saved: number, elements: number, kind: keyof typeof DECODE_NS) =>
  saved > elements * DECODE_NS[kind] * BYTES_PER_NS;

const finalSize = (value: Record<string, unknown>) => brotliCompressSync(packGeometryAsset(value, compactFloatAttribute),
  { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).byteLength;

// Compare the packed bytes, including table, index and alignment overhead.
// The faster trial compression is build-only. The final build uses the selected layout for both Brotli and gzip.
function compressedSize(value: Record<string, unknown>) {
  return brotliCompressSync(packGeometryAsset(value), { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).byteLength;
}

function encodeAxis(axis: Uint32Array): FloatAxis {
  const dictionary = new Map<number, number>();
  const indices = new Uint32Array(axis.length);
  for (let i = 0; i < axis.length; i++) {
    const word = axis[i];
    let index = dictionary.get(word);
    if (index === undefined) {
      index = dictionary.size;
      dictionary.set(word, index);
    }
    indices[i] = index;
  }
  if (dictionary.size >= axis.length * 0.7) return axis;
  const IndexArray = dictionary.size <= 256 ? Uint8Array : dictionary.size <= 65536 ? Uint16Array : Uint32Array;
  const table = { words: Uint32Array.from(dictionary.keys()), indices: IndexArray.from(indices) };
  const sorted = Uint32Array.from(table.words).sort();
  const remap = new Uint32Array(sorted.length);
  sorted.forEach((word, index) => { remap[dictionary.get(word)!] = index; });
  const sortedTable = { words: sorted, indices: IndexArray.from(indices, index => remap[index]) };
  const orderedSize = compressedSize(table);
  const sortedSize = compressedSize(sortedTable);
  if (compressedSize({ axis }) <= Math.min(orderedSize, sortedSize)) return axis;
  return sortedSize < orderedSize ? sortedTable : table;
}

type StoredAttribute = [string, unknown, number, ...unknown[]];
type StoredGeometry = { __geometry: 1; attributes: StoredAttribute[]; index: Uint16Array | Uint32Array | null };

/** Copy the shapes, storing each geometry's normals, texture coordinates and indices in their most compact predicted form. */
export function predictAttributes<T>(value: T): T {
  if (!value || typeof value !== "object" || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map(predictAttributes) as T;
  const geometry = value as unknown as StoredGeometry;
  if (geometry.__geometry === 1 && Array.isArray(geometry.attributes)) {
    const position = geometry.attributes.find(([name]) => name === "position")?.[1];
    // Non-finite inputs could produce NaN predictions, whose float32 bits engines may canonicalize differently.
    if (!(position instanceof Float32Array) || !position.every(Number.isFinite)) return value;
    const attributes = geometry.attributes.map((attribute) => {
      const [name, array] = attribute;
      if (!(array instanceof Float32Array) || !array.every(Number.isFinite)) return attribute;
      const coding = name === "normal" && array.length === position.length ? encodeNormals(array, position, geometry.index)
        : name === "uv" && array.length * 3 === position.length * 2 ? encodeUvs(array, position) : undefined;
      return coding ? [name, coding, ...attribute.slice(2)] : attribute;
    });
    const index = geometry.index ? encodeIndex(geometry.index, position.length / 3) ?? geometry.index : geometry.index;
    return { ...geometry, attributes, index } as T;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, predictAttributes(item)])) as T;
}

/** Code each index against the previous triangle and the next unused vertex, when the saving outweighs decoding. */
export function encodeIndex(index: Uint16Array | Uint32Array, vertices: number) {
  if (!(index instanceof Uint16Array || index instanceof Uint32Array) || index.length < 300) return;
  const coding = codeIndex(index, vertices);
  if (worthDecoding(finalSize({ index }) - finalSize({ index: coding }), index.length, "index")) return coding;
}

export function codeIndex(index: Uint16Array | Uint32Array, vertices: number) {
  const codes = new Uint8Array(index.length);
  const extra: number[] = [];
  let next = 0, p0 = -1, p1 = -1, p2 = -1;
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3 && t + k < index.length; k++) {
      const v = index[t + k];
      if (v === next) codes[t + k] = 0;
      else if (v === p0) codes[t + k] = 1;
      else if (v === p1) codes[t + k] = 2;
      else if (v === p2) codes[t + k] = 3;
      else {
        codes[t + k] = 4;
        const offset = v - next;
        extra.push(offset < 0 ? -offset * 2 - 1 : offset * 2);
      }
      if (v >= next) next = v + 1;
    }
    p0 = index[t]; p1 = index[t + 1]; p2 = index[t + 2];
  }
  const largest = extra.reduce((a, b) => Math.max(a, b), 0);
  const Extra = largest < 256 ? Uint8Array : largest < 65536 ? Uint16Array : Uint32Array;
  const coding: IndexCoding = { $index: 1, wide: index instanceof Uint32Array, codes, extra: ["", Extra.from(extra), 1] };
  const decoded = decodeIndex(codes, coding.extra[1], coding.wide, vertices);
  if (decoded.constructor !== index.constructor || decoded.some((v, i) => v !== index[i])) throw new Error("Index coding is not lossless");
  return coding;
}

/** Fit each texture coordinate to its best position axis and keep the residuals when the saving outweighs decoding. */
export function encodeUvs(uv: Float32Array, position: Float32Array) {
  if (uv.length < 300) return;
  const count = uv.length / 2;
  const words = new Int32Array(uv.buffer, uv.byteOffset, uv.length);
  const coding: UvCoding = { $uv: 1, axes: [0, 0], scale: [0, 0], offset: [0, 0], rest: ["", new Int32Array(uv.length), 2] };
  for (let c = 0; c < 2; c++) {
    let best: { axis: number; scale: number; offset: number; error: number } | undefined;
    for (let axis = 0; axis < 3; axis++) {
      let sp = 0, su = 0, spp = 0, spu = 0;
      for (let i = 0; i < count; i++) {
        const p = position[i * 3 + axis], u = uv[i * 2 + c];
        sp += p; su += u; spp += p * p; spu += p * u;
      }
      const determinant = count * spp - sp * sp;
      const scale = determinant ? (count * spu - sp * su) / determinant : 0;
      const offset = (su - scale * sp) / count;
      if (!Number.isFinite(scale) || !Number.isFinite(offset)) continue;
      let error = 0;
      for (let i = 0; i < count; i++) error += Math.abs(scale * position[i * 3 + axis] + offset - uv[i * 2 + c]);
      if (!best || error < best.error) best = { axis, scale, offset, error };
    }
    if (!best) return;
    coding.axes[c] = best.axis; coding.scale[c] = best.scale; coding.offset[c] = best.offset;
    for (let i = 0; i < count; i++) {
      coding.rest[1][i * 2 + c] = (words[i * 2 + c] - linearUvBits(position[i * 3 + best.axis], best.scale, best.offset)) | 0;
    }
  }
  if (worthDecoding(finalSize({ uv: ["", uv, 2] }) - finalSize({ uv: coding }), uv.length, "uv")) return coding;
}

/** Try each prediction and keep the smallest, if the saving outweighs decoding. Every form restores each normal bit. */
export function encodeNormals(normal: Float32Array, position: Float32Array, index: ArrayLike<number> | null) {
  if (normal.length < 300) return;
  const words = new Int32Array(normal.buffer, normal.byteOffset, normal.length);
  const predicted = new Int32Array(faceNormals(position, index).buffer);
  const vertices = normal.length / 3;
  const exact = new Uint8Array(vertices);
  for (let v = 0; v < vertices; v++) {
    const o = v * 3;
    exact[v] = words[o] === predicted[o] && words[o + 1] === predicted[o + 1] && words[o + 2] === predicted[o + 2] ? 1 : 0;
  }
  let best: NormalCoding | undefined;
  const originalSize = finalSize({ normal: ["", normal, 3] });
  let bestSize = originalSize;
  for (const masked of [false, true]) for (const faces of [false, true]) for (const unit of [false, true]) {
    if (!masked && !faces && !unit) continue;
    const rest: number[] = [];
    for (let v = 0; v < vertices; v++) {
      if (masked && exact[v]) continue;
      const o = v * 3;
      for (let axis = 0; axis < 3; axis++) {
        const word = words[o + axis];
        if (unit && axis === 2) {
          rest.push((((word & 0x7fffffff) - unitZBits(normal[o], normal[o + 1])) & 0x7fffffff) | (word & 0x80000000));
        } else rest.push(faces ? (word - predicted[o + axis]) | 0 : word);
      }
    }
    const residual = Int32Array.from(rest);
    const coding: NormalCoding = {
      $normals: 1, faces, unit, ...(masked ? { exact } : {}),
      // Untransformed floats can still use the per-axis float dictionaries.
      rest: ["", faces || unit ? residual : new Float32Array(residual.buffer), 3],
    };
    const size = finalSize({ normal: coding });
    if (size < bestSize) [best, bestSize] = [coding, size];
  }
  if (best && worthDecoding(originalSize - bestSize, normal.length, "normal")) return best;
}
