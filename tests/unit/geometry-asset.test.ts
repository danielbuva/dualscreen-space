import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { codeIndex, compactFloatAttribute, predictAttributes } from "../../client/build/finalGeometry";
import { decodeIndex, faceNormals, packGeometryAsset, unpackGeometryAsset } from "../../client/src/hardware/models/geometryAsset";

describe("final mesh float dictionaries", () => {
  it("round-trips mixed axes, typed indices and every IEEE-754 bit", () => {
    const special = [0, 0x80000000, 0x7fc12345, 0xffa98765, 0x7f800000, 0xff800000];
    const words = new Uint32Array(8192 * 3);
    let state = 17;
    for (let i = 0; i < words.length; i += 3) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      words[i] = special[state % special.length];
      words[i + 1] = state;
      words[i + 2] = state % 700;
    }
    const array = new Float32Array(words.buffer);
    expect(compactFloatAttribute(array, 3)?.$float32Axes).toHaveLength(3);
    const parts = { attributes: [["position", array, 3, false]], index: new Uint16Array([2, 0, 1]) };
    const asset = packGeometryAsset(parts, compactFloatAttribute);
    const restored = unpackGeometryAsset(asset.buffer) as typeof parts;
    expect(packGeometryAsset(restored)).toEqual(packGeometryAsset(parts));
  });

  it("rejects a table entry outside its dictionary", () => {
    const packed = packGeometryAsset({ attribute: { $float32Axes: [{ words: new Uint32Array([0]), indices: new Uint8Array([1]) }] } });
    expect(() => unpackGeometryAsset(packed.buffer)).toThrow("Invalid float attribute index");
  });
});

describe("final mesh predicted attributes", () => {
  function grid(size: number, indexed: boolean) {
    const positions: number[] = [];
    for (let y = 0; y <= size; y++) for (let x = 0; x <= size; x++) positions.push(x * 0.1, y * 0.07, Math.sin(x * 0.4) * Math.cos(y * 0.3) * 0.2);
    const index: number[] = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const a = y * (size + 1) + x, b = a + 1, c = a + size + 1, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
    // One repeated vertex follows three.js's read-before-write order.
    index.push(0, 0, 1);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(index);
    return indexed ? geometry : geometry.toNonIndexed();
  }
  const stored = (geometry: THREE.BufferGeometry) => ({
    __geometry: 1,
    attributes: Object.entries(geometry.attributes).map(([name, attribute]) => [name, (attribute as THREE.BufferAttribute).array, attribute.itemSize, false]),
    index: geometry.index ? Uint32Array.from(geometry.index.array) : null,
  });

  it("reproduces three.js vertex normals bit for bit", () => {
    for (const indexed of [true, false]) {
      const geometry = grid(24, indexed);
      geometry.computeVertexNormals();
      const position = geometry.getAttribute("position").array as Float32Array;
      const expected = new Uint32Array((geometry.getAttribute("normal").array as Float32Array).slice().buffer);
      const index = geometry.index ? Uint32Array.from(geometry.index.array) : null;
      expect(new Uint32Array(faceNormals(position, index).buffer)).toEqual(expected);
    }
  });

  it("round-trips computed, edited and signed normals exactly", () => {
    for (const indexed of [true, false]) {
      const geometry = grid(40, indexed);
      geometry.computeVertexNormals();
      const normal = geometry.getAttribute("normal").array as Float32Array;
      const words = new Uint32Array(normal.buffer, normal.byteOffset, normal.length);
      // Edit a share of the vertices the way transforms and custom shading do.
      for (let v = 0; v < normal.length / 3; v += 7) {
        normal[v * 3] *= 0.999;
        normal[v * 3 + 2] = -normal[v * 3 + 2];
      }
      words[5] = 0x80000000;
      words[11] = 0x00000001;
      const original = stored(geometry);
      const predicted = predictAttributes(original);
      expect(predicted.attributes.find(([name]) => name === "normal")![1]).toHaveProperty("$normals", 1);
      const restored = unpackGeometryAsset(packGeometryAsset(predicted, compactFloatAttribute).buffer);
      expect(packGeometryAsset(restored)).toEqual(packGeometryAsset(original));
    }
  });

  it("leaves attributes with non-finite values unpredicted", () => {
    const geometry = grid(30, true);
    geometry.computeVertexNormals();
    new Uint32Array((geometry.getAttribute("normal").array as Float32Array).buffer)[4] = 0x7fc12345;
    const original = stored(geometry);
    const predicted = predictAttributes(original);
    expect(predicted.attributes.find(([name]) => name === "normal")![1]).toBeInstanceOf(Float32Array);
    expect(packGeometryAsset(unpackGeometryAsset(packGeometryAsset(predicted, compactFloatAttribute).buffer))).toEqual(packGeometryAsset(original));
  });

  it("round-trips planar texture coordinates against their position axes", () => {
    const geometry = grid(40, true);
    const position = geometry.getAttribute("position").array as Float32Array;
    // Irregular shells repeat few coordinates, so the float dictionaries cannot help.
    for (let i = 0; i < position.length; i += 3) { position[i] += Math.sin(i * 1.7) * 0.013; position[i + 1] += Math.cos(i * 2.3) * 0.011; }
    const uv = new Float32Array(position.length / 3 * 2);
    for (let v = 0; v < uv.length / 2; v++) {
      uv[v * 2] = (position[v * 3] + 0.25) / 4.1;
      uv[v * 2 + 1] = 1 - position[v * 3 + 1] / 2.8 + (v % 11 === 0 ? 1e-3 : 0);
    }
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    const original = stored(geometry);
    const predicted = predictAttributes(original);
    const coding = predicted.attributes.find(([name]) => name === "uv")![1];
    expect(coding).toMatchObject({ $uv: 1, axes: [0, 1] });
    expect(packGeometryAsset(unpackGeometryAsset(packGeometryAsset(predicted, compactFloatAttribute).buffer))).toEqual(packGeometryAsset(original));
  });

  it("rejects texture coordinates whose residuals do not match the positions", () => {
    const geometry = grid(10, true);
    const original = stored(geometry);
    const coding = { $uv: 1, axes: [0, 3], scale: [1, 1], offset: [0, 0], rest: ["", new Int32Array(121 * 2), 2] };
    const predicted = { ...original, attributes: [...original.attributes, ["uv", coding, 2, false]] };
    expect(() => unpackGeometryAsset(packGeometryAsset(predicted).buffer)).toThrow("Invalid predicted texture coordinates");
  });

  it("keeps every bit of normals that match no prediction", () => {
    const normal = new Float32Array(3000);
    let state = 3;
    for (let i = 0; i < normal.length; i++) normal[i] = ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32) - 0.5;
    const original = { __geometry: 1, attributes: [["position", new Float32Array(3000), 3, false], ["normal", normal, 3, false]], index: null };
    const restored = unpackGeometryAsset(packGeometryAsset(predictAttributes(original), compactFloatAttribute).buffer);
    expect(packGeometryAsset(restored)).toEqual(packGeometryAsset(original));
  });

  it("rejects an exact mask that does not cover every vertex", () => {
    const geometry = grid(20, true);
    geometry.computeVertexNormals();
    const original = stored(geometry);
    const vertices = (original.attributes[0][1] as Float32Array).length / 3;
    const coding = { $normals: 1, faces: false, unit: false, exact: new Uint8Array(vertices - 1).fill(1), rest: ["", new Float32Array(3), 3] };
    const predicted = { ...original, attributes: original.attributes.map((attribute) => attribute[0] === "normal" ? ["normal", coding, 3, false] : attribute) };
    expect(() => unpackGeometryAsset(packGeometryAsset(predicted).buffer)).toThrow("Invalid predicted normals");
    coding.exact = new Uint8Array(vertices).fill(1);
    coding.rest[1] = new Float32Array(0);
    expect(unpackGeometryAsset(packGeometryAsset(predicted).buffer)).toBeTruthy();
  });
});

describe("final mesh index coding", () => {
  it("round-trips strip-ordered and scattered triangles in both widths", () => {
    for (const Index of [Uint16Array, Uint32Array]) {
      const triangles: number[] = [];
      for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) {
        const a = y * 31 + x;
        triangles.push(a, a + 1, a + 31, a + 1, a + 32, a + 31);
      }
      let state = 9;
      for (let i = 0; i < 600; i++) triangles.push((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % 961);
      const index = Index.from(triangles);
      const coding = codeIndex(index, 961);
      expect(coding).toMatchObject({ $index: 1, wide: Index === Uint32Array });
      const decoded = decodeIndex(coding!.codes, coding!.extra[1], coding!.wide, 961);
      expect(decoded).toBeInstanceOf(Index);
      expect(decoded).toEqual(index);
    }
  });

  it("restores the index inside a packed geometry before predicting normals", () => {
    const positions: number[] = [];
    for (let y = 0; y <= 40; y++) for (let x = 0; x <= 40; x++) positions.push(x * 0.1 + Math.sin(y) * 0.01, y * 0.1, Math.sin(x * y * 0.01));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const triangles: number[] = [];
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) { const a = y * 41 + x; triangles.push(a, a + 1, a + 41, a + 1, a + 42, a + 41); }
    geometry.setIndex(triangles);
    geometry.computeVertexNormals();
    const original = {
      __geometry: 1,
      attributes: Object.entries(geometry.attributes).map(([name, attribute]) => [name, (attribute as THREE.BufferAttribute).array, attribute.itemSize, false]),
      index: Uint16Array.from(geometry.index!.array),
    };
    const predicted = { ...predictAttributes(original), index: codeIndex(original.index, 41 * 41) };
    expect(predicted.attributes.find(([name]) => name === "normal")![1]).toHaveProperty("$normals", 1);
    expect(packGeometryAsset(unpackGeometryAsset(packGeometryAsset(predicted, compactFloatAttribute).buffer))).toEqual(packGeometryAsset(original));
  });

  it("rejects references outside the vertices or the extra values", () => {
    expect(() => decodeIndex(Uint8Array.of(0, 0, 0), [], false, 2)).toThrow("Invalid geometry index");
    expect(() => decodeIndex(Uint8Array.of(0, 4, 0), [], false, 9)).toThrow("Invalid geometry index");
    expect(() => decodeIndex(Uint8Array.of(0, 0, 0), [3], false, 9)).toThrow("Invalid geometry index");
    expect(() => decodeIndex(Uint8Array.of(0, 5, 0), [], false, 9)).toThrow("Invalid geometry index");
    expect(() => decodeIndex(Uint8Array.of(4), [131072], false, 70000)).toThrow("Invalid geometry index");
    expect(decodeIndex(Uint8Array.of(4), [131072], true, 70000)).toEqual(Uint32Array.of(65536));
  });
});
