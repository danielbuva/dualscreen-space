export const GEOMETRY_SERIALIZER_VERSION = 3;
const MAGIC = 0x31474350; // PCG1, little endian
const HEADER_BYTES = 8;
const align = (length: number) => Math.ceil(length / 8) * 8;

const arrays = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array,
  Int32Array, Uint32Array, Float32Array, Float64Array,
};

export type FloatAxis = Uint32Array | { words: Uint32Array; indices: Uint8Array | Uint16Array | Uint32Array };
type EncodeFloat = (array: Float32Array, components: number) => { $float32Axes: FloatAxis[] } | undefined;

/** Store metadata as JSON and leave the GPU-ready typed arrays in an aligned binary tail. */
export function packGeometryAsset(parts: Record<string, unknown>, encodeFloat?: EncodeFloat) {
  const buffers: { bytes: Uint8Array; offset: number }[] = [];
  let size = 0;
  const json = JSON.stringify(parts, function (this: unknown, _key, value: unknown) {
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
      const itemSize = Array.isArray(this) && typeof this[0] === "string" && this[1] === value ? Number(this[2]) : 1;
      if (encodeFloat && value instanceof Float32Array) {
        const compact = encodeFloat(value, itemSize);
        if (compact) return compact;
      }
      const array = value as InstanceType<(typeof arrays)[keyof typeof arrays]>;
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      const name = array.constructor.name;
      if (!Object.hasOwn(arrays, name)) throw new Error(`Unsupported geometry attribute: ${name}`);
      const offset = size;
      // Put the same byte of successive vertex components next to one another.
      // Modulo-256 differences are exact and compress well under Brotli.
      const lanes = array.BYTES_PER_ELEMENT * itemSize;
      const packed = new Uint8Array(bytes.length);
      let next = 0;
      for (let lane = 0; lane < lanes; lane++) {
        let previous = 0;
        for (let index = lane; index < bytes.length; index += lanes) {
          const byte = bytes[index];
          packed[next++] = byte - previous;
          previous = byte;
        }
      }
      buffers.push({ bytes: packed, offset });
      size += align(bytes.length);
      return { $array: name, offset, length: array.length, lanes };
    }
    if (typeof value === "number" && (!Number.isFinite(value) || Object.is(value, -0))) {
      return { $number: Object.is(value, -0) ? "-0" : String(value) };
    }
    return value;
  });
  const metadata = new TextEncoder().encode(json);
  const payload = align(HEADER_BYTES + metadata.length);
  const asset = new Uint8Array(payload + size);
  const header = new DataView(asset.buffer);
  header.setUint32(0, MAGIC, true);
  header.setUint32(4, metadata.length, true);
  asset.set(metadata, HEADER_BYTES);
  for (const { bytes, offset } of buffers) asset.set(bytes, payload + offset);
  return asset;
}

export function unpackGeometryAsset(asset: ArrayBuffer): Record<string, unknown> {
  const header = new DataView(asset);
  if (header.getUint32(0, true) !== MAGIC) throw new Error("Unsupported console geometry format");
  const metadataLength = header.getUint32(4, true);
  const payload = align(HEADER_BYTES + metadataLength);
  const metadata = new Uint8Array(asset, HEADER_BYTES, metadataLength);
  return JSON.parse(new TextDecoder().decode(metadata), (_key, value) => {
    if (!value || typeof value !== "object") return value;
    if (typeof value.$number === "string") return Number(value.$number);
    if (value.__geometry === 1 && Array.isArray(value.attributes)) return restoreUvs(restoreNormals(restoreIndex(value)));
    if (Object.hasOwn(value, "$float32Axes")) return restoreFloatAxes(value.$float32Axes);
    if (!Object.hasOwn(arrays, value.$array)) return value;
    const TypedArray = arrays[value.$array as keyof typeof arrays];
    if (!Number.isSafeInteger(value.offset) || value.offset < 0 || !Number.isSafeInteger(value.length) || value.length < 0) {
      throw new Error("Invalid console geometry buffer");
    }
    const packed = new Uint8Array(asset, payload + value.offset, value.length * TypedArray.BYTES_PER_ELEMENT);
    const bytes = new Uint8Array(packed.length);
    const lanes = value.lanes;
    if (!Number.isSafeInteger(lanes) || lanes < 1 || lanes > 32 || bytes.length % lanes !== 0) {
      throw new Error("Invalid console geometry stride");
    }
    let next = 0;
    for (let lane = 0; lane < lanes; lane++) {
      let previous = 0;
      for (let index = lane; index < bytes.length; index += lanes) {
        bytes[index] = previous = (previous + packed[next++]) & 255;
      }
    }
    return new TypedArray(bytes.buffer);
  });
}

function restoreFloatAxes(axes: FloatAxis[]) {
  if (!Array.isArray(axes) || axes.length < 1 || axes.length > 4) throw new Error("Invalid float attribute dimensions");
  const lengthOf = (axis: FloatAxis) => {
    if (axis instanceof Uint32Array) return axis.length;
    if (axis?.words instanceof Uint32Array && (axis.indices instanceof Uint8Array ||
      axis.indices instanceof Uint16Array || axis.indices instanceof Uint32Array)) return axis.indices.length;
    throw new Error("Invalid float attribute table");
  };
  const count = lengthOf(axes[0]);
  if (axes.some(axis => lengthOf(axis) !== count)) throw new Error("Inconsistent float attribute lengths");
  const result = new Uint32Array(count * axes.length);
  for (const [component, axis] of axes.entries()) {
    if (axis instanceof Uint32Array) {
      for (let i = 0; i < count; i++) result[i * axes.length + component] = axis[i];
    } else {
      for (let i = 0; i < count; i++) {
        const index = axis.indices[i];
        if (index >= axis.words.length) throw new Error("Invalid float attribute index");
        result[i * axes.length + component] = axis.words[index];
      }
    }
  }
  // Copy the bits through integers to retain signed zero and every NaN payload.
  return new Float32Array(result.buffer);
}

/**
 * Area-weighted vertex normals, computed in the same order and float32 steps as
 * three.js `BufferGeometry.computeVertexNormals` so stored normals that came from
 * it can be reproduced bit for bit.
 */
export function faceNormals(position: Float32Array, index: ArrayLike<number> | null) {
  const p = position;
  const n = new Float32Array(p.length);
  const vertices = p.length / 3;
  const count = index ? index.length : vertices;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = index ? index[i] : i, b = index ? index[i + 1] : i + 1, c = index ? index[i + 2] : i + 2;
    if (a >= vertices || b >= vertices || c >= vertices) throw new Error("Invalid geometry index");
    const bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2];
    const cbx = p[c * 3] - bx, cby = p[c * 3 + 1] - by, cbz = p[c * 3 + 2] - bz;
    const abx = p[a * 3] - bx, aby = p[a * 3 + 1] - by, abz = p[a * 3 + 2] - bz;
    const x = cby * abz - cbz * aby, y = cbz * abx - cbx * abz, z = cbx * aby - cby * abx;
    if (!index) {
      n[a * 3] = x; n[a * 3 + 1] = y; n[a * 3 + 2] = z;
      n[b * 3] = x; n[b * 3 + 1] = y; n[b * 3 + 2] = z;
      n[c * 3] = x; n[c * 3 + 1] = y; n[c * 3 + 2] = z;
      continue;
    }
    // Read all three sums before writing, as three.js does for repeated vertices.
    const ax = n[a * 3] + x, ay = n[a * 3 + 1] + y, az = n[a * 3 + 2] + z;
    const sbx = n[b * 3] + x, sby = n[b * 3 + 1] + y, sbz = n[b * 3 + 2] + z;
    const scx = n[c * 3] + x, scy = n[c * 3 + 1] + y, scz = n[c * 3 + 2] + z;
    n[a * 3] = ax; n[a * 3 + 1] = ay; n[a * 3 + 2] = az;
    n[b * 3] = sbx; n[b * 3 + 1] = sby; n[b * 3 + 2] = sbz;
    n[c * 3] = scx; n[c * 3 + 1] = scy; n[c * 3 + 2] = scz;
  }
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i], y = n[i + 1], z = n[i + 2];
    const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[i] = x * scale; n[i + 1] = y * scale; n[i + 2] = z * scale;
  }
  return n;
}

/**
 * Normals stored against a prediction. `exact` marks vertices whose normal equals
 * `faceNormals`; `rest` holds the other vertices in order. With `faces`, x, y and
 * (without `unit`) z are 32-bit differences from the prediction. With `unit`, z is
 * the difference of its magnitude bits from sqrt(1 - x² - y²), keeping its sign bit.
 */
export interface NormalCoding {
  $normals: 1;
  faces: boolean;
  unit: boolean;
  exact?: Uint8Array;
  rest: [string, Float32Array | Int32Array, number];
}

const unitBits = new Float32Array(1);
const unitWords = new Int32Array(unitBits.buffer);
/** The float32 bits of the non-negative unit-length z for x and y. */
export function unitZBits(x: number, y: number) {
  unitBits[0] = Math.sqrt(Math.max(0, 1 - x * x - y * y));
  return unitWords[0];
}

type StoredAttribute = [string, unknown, number, ...unknown[]];
function restoreNormals(geometry: { attributes: StoredAttribute[]; index?: unknown }) {
  const normal = geometry.attributes.find((attribute) => Array.isArray(attribute) && attribute[0] === "normal");
  const coding = normal?.[1] as NormalCoding | undefined;
  if (!normal || !coding || typeof coding !== "object" || coding.$normals !== 1) return geometry;
  const position = geometry.attributes.find((attribute) => Array.isArray(attribute) && attribute[0] === "position")?.[1];
  const index = geometry.index ?? null;
  if (!(position instanceof Float32Array) || position.length % 3 !== 0) throw new Error("Invalid predicted normals");
  if (index !== null && !(index instanceof Uint16Array || index instanceof Uint32Array)) throw new Error("Invalid predicted normals");
  const vertices = position.length / 3;
  const rest = Array.isArray(coding.rest) ? coding.rest[1] : undefined;
  const exact = coding.exact;
  if (!(rest instanceof Float32Array || rest instanceof Int32Array) || (exact !== undefined && !(exact instanceof Uint8Array && exact.length === vertices))) {
    throw new Error("Invalid predicted normals");
  }
  let restVertices = vertices;
  if (exact) for (let v = 0; v < vertices; v++) if (exact[v] === 1) restVertices--; else if (exact[v] !== 0) throw new Error("Invalid predicted normals");
  if (rest.length !== restVertices * 3) throw new Error("Invalid predicted normals");
  const predicted = exact || coding.faces ? new Int32Array(faceNormals(position, index).buffer) : undefined;
  const residual = new Int32Array(rest.buffer, rest.byteOffset, rest.length);
  const words = new Int32Array(vertices * 3);
  const floats = new Float32Array(words.buffer);
  const { faces, unit } = coding;
  if (faces && !unit && exact === undefined) {
    for (let i = 0; i < words.length; i++) words[i] = (residual[i] + predicted![i]) | 0;
    normal[1] = floats;
    return geometry;
  }
  for (let v = 0, o = 0, r = 0; v < vertices; v++, o += 3) {
    if (exact !== undefined && exact[v] === 1) {
      words[o] = predicted![o]; words[o + 1] = predicted![o + 1]; words[o + 2] = predicted![o + 2];
      continue;
    }
    let x = residual[r], y = residual[r + 1], z = residual[r + 2];
    r += 3;
    if (faces) {
      x = (x + predicted![o]) | 0;
      y = (y + predicted![o + 1]) | 0;
      if (!unit) z = (z + predicted![o + 2]) | 0;
    }
    words[o] = x;
    words[o + 1] = y;
    if (unit) z = ((unitZBits(floats[o], floats[o + 1]) + (z & 0x7fffffff)) & 0x7fffffff) | (z & 0x80000000);
    words[o + 2] = z;
  }
  normal[1] = floats;
  return geometry;
}

/**
 * Texture coordinates stored against a linear map of one position axis per
 * component: each 32-bit residual is added to the float32 bits of
 * `scale * position[axis] + offset`, evaluated in double precision.
 */
export interface UvCoding {
  $uv: 1;
  axes: [number, number];
  scale: [number, number];
  offset: [number, number];
  rest: [string, Int32Array, number];
}

const linearBits = new Float32Array(1);
const linearWords = new Int32Array(linearBits.buffer);
/** The float32 bits of a linear texture coordinate prediction. */
export function linearUvBits(position: number, scale: number, offset: number) {
  linearBits[0] = scale * position + offset;
  return linearWords[0];
}

function restoreUvs(geometry: { attributes: StoredAttribute[]; index?: unknown }) {
  const uv = geometry.attributes.find((attribute) => Array.isArray(attribute) && attribute[0] === "uv");
  const coding = uv?.[1] as UvCoding | undefined;
  if (!uv || !coding || typeof coding !== "object" || coding.$uv !== 1) return geometry;
  const position = geometry.attributes.find((attribute) => Array.isArray(attribute) && attribute[0] === "position")?.[1];
  const rest = Array.isArray(coding.rest) ? coding.rest[1] : undefined;
  const valid = position instanceof Float32Array && rest instanceof Int32Array && rest.length * 3 === position.length * 2 &&
    [0, 1].every((c) => Number.isInteger(coding.axes?.[c]) && coding.axes[c] >= 0 && coding.axes[c] < 3 &&
      Number.isFinite(coding.scale?.[c]) && Number.isFinite(coding.offset?.[c]));
  if (!valid) throw new Error("Invalid predicted texture coordinates");
  const words = new Int32Array(rest.length);
  for (let c = 0; c < 2; c++) {
    const axis = coding.axes[c], scale = coding.scale[c], offset = coding.offset[c];
    for (let i = c, p = axis; i < words.length; i += 2, p += 3) words[i] = (rest[i] + linearUvBits(position[p], scale, offset)) | 0;
  }
  uv[1] = new Float32Array(words.buffer);
  return geometry;
}

/**
 * Triangle indices stored by reference: code 0 is the next unused vertex, codes
 * 1–3 repeat a vertex of the previous triangle, and code 4 reads a zigzag offset
 * from the next unused vertex in `extra`.
 */
export interface IndexCoding {
  $index: 1;
  wide: boolean;
  codes: Uint8Array;
  extra: [string, Uint8Array | Uint16Array | Uint32Array, number];
}

export function decodeIndex(codes: Uint8Array, extra: ArrayLike<number>, wide: boolean, vertices: number) {
  const length = codes.length;
  const index = wide ? new Uint32Array(length) : new Uint16Array(length);
  const limit = wide ? vertices : Math.min(vertices, 65536);
  let next = 0, used = 0, p0 = -1, p1 = -1, p2 = -1, a = -1, b = -1;
  for (let i = 0, k = 0; i < length; i++) {
    let v: number;
    switch (codes[i]) {
      case 0: v = next; break;
      case 1: v = p0; break;
      case 2: v = p1; break;
      case 3: v = p2; break;
      case 4: {
        if (used >= extra.length) throw new Error("Invalid geometry index");
        const zigzag = extra[used++];
        v = next + (zigzag & 1 ? -(zigzag + 1) / 2 : zigzag / 2);
        break;
      }
      default: throw new Error("Invalid geometry index");
    }
    if (!(v >= 0 && v < limit)) throw new Error("Invalid geometry index");
    index[i] = v;
    if (v >= next) next = v + 1;
    // The previous triangle becomes available once all three of its corners are known.
    if (k === 0) { a = v; k = 1; } else if (k === 1) { b = v; k = 2; } else { p0 = a; p1 = b; p2 = v; k = 0; }
  }
  if (used !== extra.length) throw new Error("Invalid geometry index");
  return index;
}

function restoreIndex(geometry: { attributes: StoredAttribute[]; index?: unknown }) {
  const coding = geometry.index as IndexCoding | undefined;
  if (!coding || typeof coding !== "object" || (coding as { $index?: unknown }).$index !== 1) return geometry;
  const position = geometry.attributes.find((attribute) => Array.isArray(attribute) && attribute[0] === "position")?.[1];
  const extra = Array.isArray(coding.extra) ? coding.extra[1] : undefined;
  if (!(position instanceof Float32Array) || !(coding.codes instanceof Uint8Array) ||
    !(extra instanceof Uint8Array || extra instanceof Uint16Array || extra instanceof Uint32Array)) {
    throw new Error("Invalid geometry index");
  }
  geometry.index = decodeIndex(coding.codes, extra, coding.wide === true, position.length / 3);
  return geometry;
}
