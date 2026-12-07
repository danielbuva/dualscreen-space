import { useEffect, useMemo } from "react";
import { geometryPart, persistentCache, useGeometryPart } from "./persistentMemo";
import * as THREE from "three";
import { canvasTexture, indexedMesh, surfaceNoise, type FaceHeight } from "../geometry";
import { DS_DIMENSIONS, shoulderProfiles } from "./dimensions";
import { DS_FRONT_CORNER, DS_FRONT_CORNER_DEPTH, dsDeckJointDrop } from "./originalDSDeck";
import type { ConsoleModelProps } from "../types";
import { NO_RAYCAST, SlidingStylus } from "./parts";
import { dsOuterBottomHeight } from "./originalDSSurfaces";

const { width: W, depth: D, hingeRadius } = DS_DIMENSIONS;
const sliderCentreX = -W / 2 + 2.10;
const centreZ = D / 2 - hingeRadius;
// Work face-up, with Slot-2 at the top of the drawing. The mounting group
// turns the drawing over about X. The foot soles define the standing plane.
const pan = -0.075;
const faceHeight: FaceHeight = (x, z) => dsOuterBottomHeight(x, centreZ - z);
const X = (u: number) => (u - 0.5) * W;
const Z = (v: number) => (v - 0.5) * D;
const point = (x: number, z: number) => new THREE.Vector2(x, z);
type Loop = THREE.Vector2[];

enum Finish { Shell, Groove, Door, Well, Steel, BlackSteel, Foot, Film, Lip, Shelf, SlotWall, Bore }

function roundedPolygon(corners: number[][]): Loop {
  const path = new THREE.Shape();
  const vertices = corners.map(([x, z]) => point(x, z));
  vertices.forEach((p, i) => {
    const before = vertices[(i + vertices.length - 1) % vertices.length];
    const after = vertices[(i + 1) % vertices.length];
    const arrival = p.clone().add(before.clone().sub(p).setLength(corners[i][2]));
    const departure = p.clone().add(after.clone().sub(p).setLength(corners[i][3] ?? corners[i][2]));
    if (i === 0) path.moveTo(arrival.x, arrival.y);
    else path.lineTo(arrival.x, arrival.y);
    path.quadraticCurveTo(p.x, p.y, departure.x, departure.y);
  });
  // Corresponding rings retain the same sampling, including the straight
  // flange edges that follow the transverse curvature of the pan.
  path.closePath();
  const bounds = new THREE.Box2().setFromPoints(vertices);
  const sections = bounds.getSize(new THREE.Vector2()).length() > 2 ? 24 : 1;
  return path.curves.flatMap(curve => {
    const steps = curve instanceof THREE.LineCurve ? sections : 6;
    return Array.from({ length: steps }, (_, i) => curve.getPoint(i / steps));
  });
}

function rect(x: number, z: number, w: number, d: number, r: number) {
  return roundedPolygon([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
    [x + a * w / 2, z + b * d / 2, r]));
}

function circle(x: number, z: number, r: number) {
  return Array.from({ length: 36 }, (_, i) => {
    const a = i * Math.PI / 18;
    return point(x + r * Math.cos(a), z + r * Math.sin(a));
  });
}

function door(inset: number) {
  const left = -6.592 + inset, right = -3.166 - inset, tab = -2.53 - inset;
  const top = centreZ - 6.365 + inset, jog = centreZ - 3.42 + inset, bottom = centreZ - 0.635 - inset;
  return roundedPolygon([[left, top, 0.21 - inset], [right, top, 0.23 - inset],
    [right, jog, 0.34 + inset, 0.24 + inset], [tab, jog, 0.23 - inset, 0.31 - inset],
    [tab, bottom, 0.15], [left, bottom, 0.21 - inset]]);
}

const labelX = 0.25, labelZ = centreZ - 2.43;
const labelW = 5.45, labelD = 3.54;

// Rings run from the outer pan to the joint with the control deck. The
// negative return on the Slot-2 ring creates the floor, throat and roof of
// the opening. The rear rim has separate corner returns and a card scallop.
const smooth = (lo: number, hi: number, x: number) => THREE.MathUtils.smoothstep(x, lo, hi);
// The front lands run into the two ends of the cartridge relief.
const slotLeft = 0.289, slotRight = 0.710, slotTaper = 0.004;
const stylusX = X(0.732);
const stylusY = -0.48;
const stylusLength = 7.5;
const stylusRadius = 0.20;
export const DS_STYLUS_TRAVEL = stylusLength + 0.10;
export const DS_STYLUS_HOLDER: [number, number, number] = [stylusX, stylusY + faceHeight(stylusX, D / 2), D / 2];
const slotWeight = (u: number) => THREE.MathUtils.smootherstep(u, slotLeft, slotLeft + slotTaper)
  * (1 - THREE.MathUtils.smootherstep(u, slotRight - slotTaper, slotRight));
function landWeight(u: number) {
  return smooth(0.110, 0.129, Math.min(u, 1 - u)) * (1 - slotWeight(u));
}

// Angular samples keep the guide's elliptical nose smooth at every rim level.
const tunnelStops = [-1.001, ...Array.from({ length: 25 }, (_, i) => -Math.cos(i * Math.PI / 24)), 1.001];

const rollHeight = 0.86;
// The last narrow turn meets the control deck at its parting line.
const sideRollWidth = 0.205;
const shoulder = shoulderProfiles.phat;
// Move the pan inboard of the full throw. The tray remains continuous through
// the lower return, the inner wall and the mating face beneath the deck.
const shoulderJoint = shoulder.inner - 0.045;
const shoulderBack = centreZ - (shoulder.front + shoulder.travel + 0.039);

function perimeter(roll: number, landInset: number, slotFront: number, cardDepth: number, stylusDepth: number, stylusWidth: number, seat: number, joint: number) {
  const points: Loop = [];
  const side = (z: number) => 0.014 + (1 - joint) * (0.10
    + 0.36 * smooth(centreZ - 0.38, centreZ - 0.17, z)) + roll * sideRollWidth;
  const panRadius = 0.96 + 0.12 * roll;
  const frontRadius = THREE.MathUtils.lerp(panRadius, DS_FRONT_CORNER, joint);
  const frontDepth = THREE.MathUtils.lerp(panRadius, DS_FRONT_CORNER_DEPTH, joint);
  const rearRadius = 0.47 + 0.13 * roll;
  const edge = (x: number, front: boolean) => {
    const u = x / W + 0.5;
    if (front) {
      const relief = slotWeight(u), land = landWeight(u);
      const wing = 0.043 * roll + 0.003 * seat;
      return -D / 2 + (1 - relief - land) * wing + relief * slotFront + land * landInset;
    }
    const shoulderReturn = smooth(shoulderJoint - 0.067, shoulderJoint, Math.abs(x));
    const card = smooth(0.37, 0.373, u) * (1 - smooth(0.627, 0.63, u));
    const distance = Math.abs(x - X(0.497));
    const halfSpan = 0.94, rise = 0.27;
    const radius = (halfSpan * halfSpan + rise * rise) / (2 * rise);
    const scallop = distance < halfSpan ? Math.sqrt(radius * radius - distance * distance) - (radius - rise) : 0;
    const gap = Math.abs(x - stylusX) / stylusWidth;
    const tunnel = gap < 1.00001 && stylusDepth > 0
      ? stylusDepth - (stylusWidth * smooth(0.20, 0.96, stylusDepth) + 0.24 * smooth(1.03, 1.85, stylusDepth)) * (1 - Math.sqrt(Math.max(0, 1 - gap * gap))) : 0;
    const rear = THREE.MathUtils.lerp(D / 2 - 0.009 * roll, shoulderBack - 0.09 * roll, shoulderReturn);
    return rear - THREE.MathUtils.lerp(scallop, 1.24, card * cardDepth) - tunnel;
  };
  // Keep corresponding samples on both sides of each bend, even as the
  // stylus tunnel narrows. Long wall quads follow the straight runs.
  const straight = (front: boolean) => {
    const bound = W / 2 - (front ? frontRadius : rearRadius);
    const stops = front
      ? [0.110, 0.129, slotLeft, slotLeft + slotTaper, slotRight - slotTaper, slotRight, 0.871, 0.890].map(X)
        .concat([-0.68, -0.59, 0.59, 0.68].map(dx => sliderCentreX + dx)).sort((a, b) => a - b)
      : [0.180, 0.218, 0.37, 0.373, 0.4225, 0.439, 0.541, 0.5575, 0.627, 0.63].map(X).concat(
        tunnelStops.map(t => stylusX + t * stylusWidth), [0.782, 0.820].map(X),
        [-shoulderJoint, -shoulderJoint + 0.067, shoulderJoint - 0.067, shoulderJoint],
      ).sort((a, b) => a - b);
    const xs = [-bound];
    for (const stop of [...stops, bound]) {
      const start = xs[xs.length - 1];
      // The tunnel already has angular samples around its rounded tip.
      const tunnel = !front && start >= stylusX - stylusWidth * 1.002 && stop <= stylusX + stylusWidth * 1.002;
      const atSlotShoulder = front && (start === X(slotLeft) || start === X(slotRight - slotTaper));
      // Use the wall span for subdivision so the widening corner blend
      // retains the same vertex correspondence all the way to the flat pan.
      const wallBound = W / 2 - 0.64;
      const span = (stop === bound ? wallBound : stop) - (start === -bound ? -wallBound : start);
      const count = front ? Math.max(2, Math.ceil(span / (atSlotShoulder ? 0.008 : 0.036))) : tunnel ? 1 : 10;
      for (let i = 1; i <= count; i++) xs.push(i === count ? stop : start + (stop - start) * i / count);
    }
    if (!front) xs.reverse();
    for (const x of xs) {
      const z = edge(x, front);
      if (!front) {
        const t = (x - stylusX) / stylusWidth;
        // Sample the straight flanks between the rounded nose and the rear
        // edge. The corresponding vertices collapse when the tunnel closes.
        if (Math.abs(t - 1) < 1e-8 || Math.abs(t + 1.001) < 1e-8) {
          const prev = points[points.length - 1];
          for (let i = 1; i < 8; i++) points.push(point(
            THREE.MathUtils.lerp(prev.x, x, i / 8), THREE.MathUtils.lerp(prev.y, z, i / 8)));
        }
      }
      points.push(point(x, z));
    }
  };
  const sideSeat = (z: number) => 0.082 * seat * smooth(D / 2 - 1.35 - 0.02 * D, D / 2 - 0.88, z);
  const corner = (sign: number, front: boolean, start: number) => {
    const radius = front ? frontRadius : rearRadius;
    const end = front ? -1 : 1;
    const tangent = sign * (W / 2 - radius);
    const edgeZ = edge(tangent, front);
    const centerZ = front ? -D / 2 + frontDepth : edgeZ - radius;
    for (let i = 1; i < 12; i++) {
      const a = start + i * Math.PI / 24;
      const z = centerZ + end * (edgeZ - centerZ) * Math.sin(a);
      points.push(point(tangent + (radius - side(z) - sideSeat(z)) * Math.cos(a), z));
    }
  };
  const sidewall = (sign: number) => {
    const end = edge(W / 2 - rearRadius, false) - rearRadius;
    const start = end - 0.55;
    const front = -D / 2 + frontDepth;
    const zs = [...Array.from({ length: 32 }, (_, i) => front + (start - front) * i / 32),
      ...Array.from({ length: 12 }, (_, i) => start + (end - start) * i / 11)];
    if (sign < 0) zs.reverse();
    for (const z of zs) points.push(point(sign * (W / 2 - side(z) - sideSeat(z)), z));
  };
  straight(true);
  corner(1, true, -Math.PI / 2);
  sidewall(1);
  corner(1, false, 0);
  straight(false);
  corner(-1, false, Math.PI / 2);
  sidewall(-1);
  corner(-1, true, Math.PI);
  return points;
}

const capSections = [
  ...[0, 2, 2.92, 3.06, 3.28, 3.75, 3.88, 4, 4.12, 4.23, 4.48, 5, 5.55, 5.9, 6.2, 6.35, 6.5, 6.65, 6.8, 6.95, 7.07, 7.16, 7.22]
    .flatMap(x => x ? [[0, -x], [0, x]] : [[0, 0]]),
  ...[-0.55, -0.43, -0.31, -0.19, -0.07, 0.06, 6.49, 6.60, 6.7, 6.80, 6.9, 7, 7.09, 7.17, 7.24]
    .map(z => [1, centreZ - z]),
];

export function trayGeometry(thickness: number) {
  const positions: number[] = [];
  const batches: number[][] = Array.from({ length: Finish.Bore + 1 }, () => []);
  const boreShade = new Map<number, number>();
  const capFaces: { start: number; end: number; h: number; reverse: boolean }[] = [];
  const vertexRing = (loop: Loop, h: number, formGuide = false, landRise = 0) => {
    const start = positions.length / 3;
    for (const { x, y: z } of loop) {
      const guide = z > Z(0.74) ? 1 - smooth(0.14, 0.47, Math.abs(x - stylusX)) : 0;
      const land = z < -D / 3 ? landWeight(x / W + 0.5) : 0;
      // Blend the pan curvature into the parting line of the control deck.
      const joint = dsDeckJointDrop(x);
      const depth = pan - h;
      const weight = Math.min(1, Math.max(0, 1 - depth / (thickness + pan)));
      // The exposed cartridge roof is flat along the insertion direction.
      const roof = slotWeight(x / W + 0.5) * (z < -D / 3 ? smooth(0.70, 0.94, depth) : 0);
      const offset = THREE.MathUtils.lerp(faceHeight(x, z), faceHeight(x, centreZ - 6.40), roof);
      const bottom = h + joint * (1 - weight) + offset * weight;
      const nose = Math.hypot(x - stylusX, Math.max(0, centreZ - z - 0.83));
      const guideOffset = formGuide ? guide * (pan - h - 0.130 * (1 - smooth(0, 0.36, nose))) : 0;
      positions.push(x, bottom + guideOffset + landRise * land, z);
    }
    return start;
  };
  const cap = (loop: Loop, h: number, material: Finish, holes: Loop[] = [], reverse = false) => {
    const indices = batches[material];
    const triangles = THREE.ShapeUtils.triangulateShape(loop, holes);
    const points = loop.concat(...holes);
    const start = vertexRing(points, h);
    // Cut the broad planar facets at molding sections before bending them.
    // Restrict the cuts to the footprint of this face.
    const bounds = new THREE.Box2().setFromPoints(points);
    const cuts = h === -thickness ? [] : capSections.filter(([axis, cut]) =>
      cut > bounds.min.getComponent(axis) && cut < bounds.max.getComponent(axis));
    const crossings = new Map<string, number>();
    const emit = (polygon: number[], section: number) => {
      for (; section < cuts.length; section++) {
        const [axis, cut] = cuts[section];
        const value = (i: number) => axis === 0 ? points[i].x : points[i].y;
        if (!polygon.some(i => value(i) < cut - 1e-7) || !polygon.some(i => value(i) > cut + 1e-7)) continue;
        const low: number[] = [], high: number[] = [];
        let a = polygon[polygon.length - 1];
        for (const b of polygon) {
          const da = value(a) - cut, db = value(b) - cut;
          if (da * db < 0 && Math.min(Math.abs(da), Math.abs(db)) > 1e-7) {
            const key = section + "/" + Math.min(a, b) + "/" + Math.max(a, b);
            let index = crossings.get(key);
            if (index === undefined) {
              const pt = points[a].clone().lerp(points[b], da / (da - db));
              index = points.push(pt) - 1;
              vertexRing([pt], h);
              crossings.set(key, index);
            }
            low.push(index);
            high.push(index);
          }
          if (db <= 1e-7) low.push(b);
          if (db >= -1e-7) high.push(b);
          a = b;
        }
        emit(low, section + 1);
        emit(high, section + 1);
        return;
      }
      for (let i = 2; i < polygon.length; i++) indices.push(start + polygon[0],
        start + polygon[reverse ? i - 1 : i], start + polygon[reverse ? i : i - 1]);
    };
    for (const tri of triangles) emit(tri, 0);
    capFaces.push({ start, end: positions.length / 3, h, reverse });
  };
  type Level = [outline: Loop, height: number, formGuide?: boolean, landRise?: number];
  const loft = (levels: Level[], material: Finish) => {
    const indices = batches[material];
    let prior = vertexRing(...levels[0]);
    for (const level of levels.slice(1)) {
      const [loop] = level;
      const next = vertexRing(...level);
      for (let i = 0; i < loop.length; i++) {
        const j = (i + 1) % loop.length;
        indices.push(prior + i, next + i, prior + j, prior + j, next + i, next + j);
      }
      prior = next;
    }
  };
  const levels: Level[] = [];
  // Set the pan back from the feet and sample the last elliptical
  // edge roll; at the center of the front edge it folds around the slot.
  const rim = (h: number, slot: number, card: number, stylus: number, halfWidth: number, formGuide = false, landInset?: number, landRise = 0) => {
    const drop = Math.max(0, pan - h);
    const roll = 1 - Math.sqrt(1 - Math.max(0, 1 - drop / rollHeight) ** 2);
    const seat = 1 - THREE.MathUtils.smoothstep(drop, 0.43, thickness + pan);
    // Ease the upper front wall under the deck's small parting bevel.
    const joint = THREE.MathUtils.smoothstep(-h, 0.56, 0.89);
    // Continue the rear pocket into the case at pen height. The upper finger channel and lower sill stay in place.
    const blend = (thickness + h) / (thickness + pan);
    const layer = h + THREE.MathUtils.lerp(dsDeckJointDrop(stylusX), faceHeight(stylusX, D / 2), blend);
    const bore = formGuide ? 0 : (stylusRadius + 0.022) ** 2 - (layer - DS_STYLUS_HOLDER[1]) ** 2;
    const tunnel = bore > 0 ? stylusLength + 0.10 : stylus;
    const loop = perimeter(roll, landInset ?? 0.12 * roll, slot, card, tunnel,
      Math.max(halfWidth, Math.sqrt(Math.max(0, bore))), seat, joint);
    if (joint > 0) {
      for (const p of loop) {
        p.y += 0.014 * joint * (1 - THREE.MathUtils.smoothstep(p.y, -D / 2, -D / 2 + 0.68));
      }
    }
    // Sink the volume track into the front wall so the thumb tab sits
    // behind the deck lip at every position along its travel.
    const sliderDepth = 0.15 * THREE.MathUtils.smoothstep(-h, 0.795, 0.825)
      * (1 - THREE.MathUtils.smoothstep(-h, 1.075, 1.115));
    if (sliderDepth > 0) {
      for (const p of loop) {
        if (p.y < -D / 3) {
          const dx = Math.abs(p.x - sliderCentreX);
          p.y += sliderDepth * (1 - THREE.MathUtils.smoothstep(dx, 0.59, 0.68));
        }
      }
    }
    levels.push([loop, h, formGuide, landRise]);
  };
  // The stylus entry runs into a shallow, round-ended finger channel.
  // The front land has a rounded rear bead, a broad face and a short nose.
  rim(pan,         0.62, 0, 1.81, 0.38,  false,     0.055);
  rim(pan - 0.001, 0.603, 0, 1.78, 0.352,  true, 0.045, 0.003);
  rim(pan - 0.007, 0.592, 0, 1.73, 0.304, true, 0.039, 0.004);
  rim(pan - 0.026, 0.585, 0, 1.65, 0.242, true, 0.034, 0.008);
  rim(-0.152,      0.579, 0, 1.60, 0.190, true, 0.031, 0.014);
  rim(-0.215,      0.578, 0, 1.56, 0.159, true, 0.028, 0.012);
  rim(-0.244,      0.577, 0, 0.888, 0.157, true, 0.026, 0.006);
  rim(-0.252,      0.577, 0, 0.864, 0.153, true, 0.025);
  rim(-0.262, 0.577, 0, 0.864, 0.153, true, 0.024);
  rim(-0.325, 0.577, 0, 0.864, 0.153, false, 0.024);
  rim(-0.337, 1.31, 0, 0.864, 0.153);
  // Fold the scalloped rear edge inward to make the card slot floor, then
  // back out at the roof. The thumb scoop looks directly into this cavity.
  rim(-0.365, 1.34, 0, 0.864, 0.153);
  rim(-0.377, 1.34, 1, 0.864, 0.153);
  rim(-0.46, 1.34, 1, 0.864, 0.153);
  rim(-0.55, 1.34, 1, 0.864, 0.153);
  rim(-0.62, 1.34, 1, 0.864, 0.153);
  // A short return at the back of the tunnel leaves the deep channel
  // visible ahead of a transverse sill inside its mouth.
  rim(-0.64, 1.34, 1, 0.222, 0.145);
  rim(-0.69, 1.34, 1, 0.215, 0.145);
  rim(-0.70, 1.34, 1, 0.199, 0.145);
  rim(-0.704, 1.34, 1, 0, 0.145);
  rim(-0.795, 1.34, 1, 0, 0.145);
  rim(-0.83, 1.34, 1, 0, 0.145);
  rim(-1.074, 1.34, 1, 0, 0.145);
  const shelfRow = levels.length - 1;
  rim(-1.074, 0.055, 1, 0, 0.145);
  rim(-1.080, 0.068, 1, 0, 0.145);
  rim(-1.085, 0.067, 0, 0, 0.145);
  rim(-1.10, 0.043, 0, 0, 0.145);
  rim(-1.115, 0.026, 0, 0, 0.145);
  rim(-thickness, 0, 0, 0, 0.145);
  const shelfU = 0.50, shelfV = (D - hingeRadius - 7.025) / D;
  const shelfHole = circle(X(shelfU), Z(shelfV), 0.197);
  const shelfEdge = (row: number) => levels[row][0].filter(p =>
    p.y < 0 && p.x >= X(slotLeft) && p.x <= X(slotRight));
  const outside = shelfEdge(shelfRow + 1), inside = shelfEdge(shelfRow);
  const retainingGap = rect(0, centreZ - 6.739, 5.80, 0.043, 0.017);
  cap([...outside, ...inside.slice(1, -1).reverse()], levels[shelfRow][1], Finish.Shelf, [shelfHole, retainingGap]);
  loft([[retainingGap, levels[shelfRow][1]], [retainingGap, -thickness]], Finish.Well);
  // Keep one continuous strip down the rounded walls. Only the shelf needs
  // a separate triangulation, since it has a screw hole.
  const firstRing = vertexRing(...levels[0]);
  const rimStarts = [firstRing];
  let prior = levels[0][0].map((_, i) => firstRing + i);
  for (let row = 1; row < levels.length; row++) {
    const [loop, h] = levels[row];
    const start = vertexRing(...levels[row]);
    rimStarts.push(start);
    const next = loop.map((p, i) => row === shelfRow + 1 && p.equals(levels[shelfRow][0][i]) ? prior[i] : start + i);
    if (row !== shelfRow + 1) {
      for (let i = 0; i < loop.length; i++) {
        const j = (i + 1) % loop.length;
        const x = (loop[i].x + loop[j].x) / 2, z = loop[i].y;
        const gbaSlot = z < 0 && x > X(slotLeft) && x < X(slotRight) && h <= -0.337 && h >= -1.074;
        const cardSlot = z > 0 && x > X(0.37) && x < X(0.63) && h <= -0.377 && h >= -1.085;
        const stylusSlot = z > Z(0.74) && Math.abs(x - stylusX) <= 0.155 && h <= -0.325 && h >= -0.69;
        const shelfWall = row >= 3 && row <= 7 && z < 0 && x > X(slotLeft) && x < X(slotRight);
        const sill = z > Z(0.94) && Math.abs(x - stylusX) <= 0.155 && h <= -0.70 && h >= -0.704;
        const shoulderPocket = Math.abs(x) > shoulderJoint - 0.067 && z > shoulderBack - 0.28;
        const target = batches[sill ? Finish.Bore : gbaSlot || cardSlot || stylusSlot || shoulderPocket
          ? Finish.Well : shelfWall ? Finish.SlotWall : Finish.Shell];
        target.push(prior[i], prior[j], next[i], prior[j], next[j], next[i]);
      }
    }
    prior = next;
  }
  cap(levels[levels.length - 1][0], -thickness, Finish.Shell, [], true);

  const holes: Loop[] = [door(0)];
  const bed = (inset: number) => rect(labelX, labelZ, labelW - inset * 2, labelD - inset * 2, 0.13 - inset / 2);
  const plaque = (inset: number) => rect(-0.036, centreZ - 5.30, 3.54 - 2 * inset, 1.02 - 2 * inset, 0.13 - inset);
  holes.push(bed(0), plaque(0));
  loft([[bed(0), pan], [bed(0.014), pan - 0.003], [bed(0.028), pan - 0.014], [bed(0.042), pan - 0.017]], Finish.Lip);
  cap(bed(0.042), pan - 0.017, Finish.Lip);
  loft([[bed(0.045), pan - 0.017], [bed(0.051), pan - 0.009]], Finish.Film);
  cap(bed(0.051), pan - 0.009, Finish.Film);
  loft([[plaque(0), pan], [plaque(0.005), pan - 0.002], [plaque(0.014), pan - 0.008],
    [plaque(0.021), pan - 0.010]], Finish.Shell);
  cap(plaque(0.021), pan - 0.010, Finish.Shell);

  // The retaining ledge follows the jog in the installed cover. Under it
  // the battery body is rectangular, with shallow keeper lands on the long
  // wall. The screw boss and two round reliefs are on the inboard ledge.
  const bay = (inset: number) => {
    const left = -6.575 + inset, right = -3.197 - inset;
    const rail = left + 0.175;
    const rear = centreZ - 0.78 - inset, front = centreZ - 6.145 + inset;
    const latch = -5.46;
    const outerFront = centreZ - 6.345 + inset, outerRear = centreZ - 0.652 - inset;
    return roundedPolygon([[left, outerFront, 0.27], [latch, outerFront, 0.018],
      [latch, front, 0.02], [-5.33, front, 0.05], [-5.04, front - 0.112, 0.13],
      [-4.81, front - 0.14, 0.10], [-4.59, front - 0.115, 0.10], [-4.32, front, 0.12],
      [right, front, 0.09], [right, rear, 0.07], [latch, rear, 0.02],
      [latch, outerRear, 0.018], [left, outerRear, 0.26], [left, centreZ - 1.32, 0.035],
      [rail, centreZ - 1.32, 0.035], [rail, centreZ - 3.26, 0.035],
      [left, centreZ - 3.26, 0.035], [left, centreZ - 3.76, 0.035],
      [rail, centreZ - 3.76, 0.035], [rail, centreZ - 5.70, 0.035],
      [left, centreZ - 5.70, 0.035]]);
  };
  const ledge = pan - 0.32;
  const bossHoles = [[-2.975, 1.09, 0.155], [-2.776, 1.69, 0.165], [-2.776, 2.11, 0.165],
    [-2.853, 3.005, 0.142]].map(([x, z, r]) => circle(x, centreZ - z, r));
  loft([[door(0), pan], [door(0.009), ledge]], Finish.Shell);
  cap(door(0.009), ledge, Finish.Shell, [bay(0), ...bossHoles]);
  for (const bore of bossHoles) {
    loft([[bore, ledge], [bore, ledge - 0.21]], Finish.Bore);
    cap(bore, ledge - 0.21, Finish.Well);
  }
  loft([[bay(0), ledge], [bay(0.028), pan - 0.84]], Finish.Bore);
  cap(bay(0.028), pan - 0.84, Finish.Well);

  cap(door(0.009), pan - 0.045, Finish.Groove, [door(0.025)]);
  const captiveRadius = 0.282;
  const captive = circle(X(0.308), centreZ - 3.01, captiveRadius);
  loft([[door(0.016), ledge + 0.008], [door(0.019), pan - 0.049],
    [door(0.023), pan - 0.018], [door(0.027), pan]], Finish.Groove);
  cap(door(0.027), pan, Finish.Door, [captive]);

  const screw = (x: number, z: number, h: number, r: number, metal: Finish) => {
    const head = circle(x, z, r);
    loft([[circle(x, z, r * 1.08), h - 0.026], [head, h - 0.014],
      [circle(x, z, r * 0.82), h]], metal);
    const cross = Array.from({ length: 12 }, (_, i) => {
      const arm = -Math.floor(i / 3) * Math.PI / 2 + 0.51;
      const dx = [-0.115, -0.115, 0.115][i % 3] * r;
      const dz = [0.115, 0.61, 0.61][i % 3] * r;
      return point(x + dx * Math.cos(arm) - dz * Math.sin(arm), z + dx * Math.sin(arm) + dz * Math.cos(arm));
    });
    cap(circle(x, z, r * 0.82), h, metal, [cross]);
    const socket = cross.map(p => point(x + (p.x - x) * 0.78, z + (p.y - z) * 0.78));
    loft([[cross.slice().reverse(), h], [socket.slice().reverse(), h - 0.018]], Finish.BlackSteel);
    cap(socket, h - 0.018, Finish.Well);
  };
  const well = (u: number, v: number, radius: number, h: number, depth: number, captiveHead = false, headRadius = radius * 0.54) => {
    const x = X(u), z = Z(v);
    const opening = (r: number) => circle(x, z, r);
    const deep = depth > 0.4;
    const fillet = deep ? 0.022 : 0.020;
    const bore = opening(radius - fillet);
    loft([[opening(radius), h], [opening(radius - fillet * 0.46), h - fillet * 0.11],
      [opening(radius - fillet * 0.84), h - fillet * 0.46],
      [bore, h - fillet]], Finish.Shell);
    const floor = opening(radius - fillet - (deep ? 0.012 : 0.018));
    const boreStart = positions.length / 3;
    loft([[bore, h - fillet], [floor, h - depth]], deep ? Finish.Bore : Finish.Groove);
    cap(floor, h - depth, Finish.Well);
    screw(x, z, h - depth + 0.022, headRadius, captiveHead ? Finish.Steel : deep ? Finish.Well : Finish.BlackSteel);
    if (deep) {
      // Ambient light enters at the mouth and falls off towards the fastener.
      for (let i = boreStart; i < positions.length / 3; i++) {
        const drop = h + faceHeight(positions[3 * i], positions[3 * i + 2]) - positions[3 * i + 1];
        boreShade.set(i, Math.round(255 * (1 - 0.70 * smooth(0, depth, drop))));
      }
    }
    return opening(radius);
  };
  const cup = (r: number) => circle(X(0.308), centreZ - 3.01, r);
  loft([[captive, pan], [cup(0.273), pan + 0.007], [cup(0.255), pan + 0.009],
    [cup(0.246), pan + 0.003]], Finish.Lip);
  well(0.308, (D - hingeRadius - 3.01) / D, 0.246, pan + 0.003, 0.095, true, 0.197);
  const shellWell = (x: number, z: number) => well(0.5 + x / W, (D - hingeRadius - z) / D, 0.236, pan, 0.91);
  holes.push(shellWell(6.05, 1.50), shellWell(6.05, 6.21), shellWell(-4.21, -0.225));

  // The rear screw sits above a short, straight sill in a flat-bottomed pocket.
  const pocketX = 2.55, pocketZ = centreZ + 0.475;
  const pocket = (inset: number, end: number) => {
    const w = 0.245 - inset, top = pocketZ - 0.242 + inset, bottom = pocketZ + end;
    return roundedPolygon([[pocketX - w, top, 0.22 - inset], [pocketX + w, top, 0.22 - inset],
      [pocketX + w, bottom, 0.018], [pocketX - w, bottom, 0.018]]);
  };
  const mouth = pocket(0, 0.122), bore = pocket(0.020, 0.103);
  const shelf = pocket(0.032, 0.081), inner = pocket(0.032, 0.037);
  holes.push(mouth);
  loft([[mouth, pan], [pocket(0.012, 0.103), pan - 0.003], [bore, pan - 0.019]], Finish.Shell);
  loft([[bore, pan - 0.019], [shelf, pan - 0.105]], Finish.Bore);
  const bottomEdge = (loop: Loop) => loop.filter(p => p.y > pocketZ);
  loft([[inner, pan - 0.105], [pocket(0.043, 0.026), pan - 0.215]], Finish.Groove);
  cap([...bottomEdge(shelf), ...bottomEdge(inner).reverse()], pan - 0.105, Finish.Shell);
  cap(pocket(0.043, 0.026), pan - 0.215, Finish.Well);
  screw(pocketX, pocketZ - 0.039, pan - 0.197, 0.122, Finish.BlackSteel);
  well(shelfU, shelfV, 0.197, levels[shelfRow][1], 0.145);

  // Sample the straight sides as well as the corners so the crown shades smoothly.
  const footOutline = Array.from({ length: 48 }, (_, i) => {
    const angle = i * Math.PI / 24, x = Math.cos(angle), z = Math.sin(angle);
    const radius = 0.5 / (x ** 4 + z ** 4) ** (1 / 4);
    return point(x * radius, z * radius);
  });
  for (const [x, z] of [[-5.01, 6.01], [4.60, 6.01], [-5.0, 0.24], [4.98, 0.24]]) {
    const foot = (size: number, crown = 0) => footOutline.map(p => {
      const scale = size * THREE.MathUtils.lerp(1, 0.5 / p.length(), crown);
      return point(x + scale * p.x, centreZ - z + scale * p.y);
    });
    const socket = foot(0.405);
    if (x > 0 || z < 1) {
      holes.push(socket);
      loft([[socket, pan], [foot(0.384), pan - 0.031]], Finish.Shell);
      cap(foot(0.384), pan - 0.031, Finish.Well);
    }
    loft([[foot(0.368), pan - 0.029], [foot(0.372), pan], [foot(0.370), -0.052], [foot(0.357), -0.036],
      [foot(0.325, 0.16), -0.022], [foot(0.268, 0.5), -0.011], [foot(0.188, 0.85), -0.005],
      [foot(0.090, 1), -0.001], [foot(0.025, 1), 0]], Finish.Foot);
    cap(foot(0.025, 1), 0, Finish.Foot);
  }

  cap(levels[0][0], pan, Finish.Shell, holes);

  const uvs = [];
  for (let i = 0; i < positions.length; i += 3) uvs.push(positions[i] * 0.48, positions[i + 2] * 0.48);
  for (const i of batches[Finish.Film]) {
    uvs[2 * i] = 0.5 + (positions[3 * i] - labelX) / (labelW - 0.102);
    uvs[2 * i + 1] = 0.5 - (positions[3 * i + 2] - labelZ) / (labelD - 0.102);
  }
  // Emit each finish directly in its original triangle order.
  const geometry = indexedMesh(positions, batches.flat(), uvs);
  let start = 0;
  batches.forEach((triangles, material) => {
    if (triangles.length) geometry.addGroup(start, triangles.length, material);
    start += triangles.length;
  });
  const colors = new Uint8Array(positions.length).fill(255);
  for (const [i, shade] of boreShade) colors.fill(shade, i * 3, i * 3 + 3);
  geometry.setAttribute("color", new THREE.Uint8BufferAttribute(colors, 3, true));
  // Port folds add rings at irregular intervals. Estimate each side and
  // corner tangent from its two chords, weighted by the opposite length,
  // so a long quad cannot pull the highlight across a closely sampled bend.
  const normals = geometry.getAttribute("normal");
  const position = geometry.getAttribute("position");
  const read = (row: number, i: number) => new THREE.Vector3().fromBufferAttribute(position, rimStarts[row] + i);
  const tangent = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const left = b.clone().sub(a), right = c.clone().sub(b);
    const l = left.length(), r = right.length();
    if (l < 1e-7) return right;
    if (r < 1e-7) return left;
    return left.multiplyScalar(r / l).addScaledVector(right, l / r);
  };
  const panNormal = (x: number, z: number, h: number) => {
    const weight = 1 - (pan - h) / (thickness + pan);
    const dx = (faceHeight(x + 0.001, z) - faceHeight(x - 0.001, z)) / 0.002;
    const dz = (faceHeight(x, z + 0.001) - faceHeight(x, z - 0.001)) / 0.002;
    return new THREE.Vector3(-weight * dx, 1, -weight * dz).normalize();
  };
  for (const { start, end, h, reverse } of capFaces) {
    if (h < pan - 0.10) continue;
    for (let i = start; i < end; i++) {
      const n = panNormal(position.getX(i), position.getZ(i), h);
      if (reverse) n.negate();
      normals.setXYZ(i, n.x, n.y, n.z);
    }
  }
  levels.forEach(([loop], row) => {
    loop.forEach(({ x, y: z }, i) => {
      // Leave the hard folds at the cartridge and stylus openings intact.
      if (z < 0 ? x >= X(slotLeft) && x <= X(slotRight) : Math.abs(x) < W * 0.265) return;
      if (z < -D / 3 && levels[row][1] <= -0.795 && Math.abs(x - sliderCentreX) <= 0.68) return;
      const count = loop.length;
      const p = read(row, i);
      const along = tangent(read(row, (i + count - 1) % count), p, read(row, (i + 1) % count));
      // The folded shelf has two coincident rows along the rest of the rim.
      const lower = row === shelfRow + 1 ? shelfRow - 1 : Math.max(0, row - 1);
      const upper = row === shelfRow ? shelfRow + 2 : Math.min(levels.length - 1, row + 1);
      const n = row === 0 ? panNormal(x, z, pan)
        : along.cross(tangent(read(lower, i), p, read(upper, i))).normalize();
      normals.setXYZ(rimStarts[row] + i, n.x, n.y, n.z);
    });
  });
  return geometry;
}

function inventoryLabel() {
  return canvasTexture(800, 490, (g) => {
    g.fillStyle = "#3b3938";
    g.fillRect(0, 0, 800, 490);
    g.fillStyle = "#bab8b4";
    g.font = "bold 31px sans-serif";
    g.fillText("DualScreen", 18, 47);
    g.font = "bold 22px sans-serif";
    g.fillText("NTR-001", 394, 47);
    g.textAlign = "right";
    g.fillText("SERIES 04", 782, 50);
    g.textAlign = "left";
    g.fillRect(18, 60, 764, 2);
    g.font = "bold 22px sans-serif";
    g.fillText("ASSEMBLY   LOWER HOUSING", 18, 88);
    g.fillText("PACK SIZE   SERIES 003", 18, 113);
    g.fillText("BAY TYPE    REMOVABLE PACK", 18, 138);
    // A generic inspection field occupies the certification block's position.
    g.fillRect(557, 101, 47, 28);
    g.fillStyle = "#343335";
    g.fillText("04", 567, 123);
    g.fillStyle = "#bab8b4";
    g.textAlign = "right";
    g.font = "bold 27px sans-serif";
    g.fillText("INSPECTED", 782, 126);
    g.textAlign = "left";
    g.font = "19px sans-serif";
    ["To replace the battery pack, loosen the captive screw and lift the cover.",
      "Align the contacts and slide the pack under the retaining lip. Press the pack",
      "flat into its compartment. Refit the cover and tighten the captive screw",
      "before using the system."].forEach((line, i) => g.fillText(line, 18, 164 + i * 22, 764));
    g.font = "bold 22px sans-serif";
    g.fillText("SERIAL NUMBER AND PRODUCTION RECORD", 18, 257);
    g.fillStyle = "#d3cdc1";
    g.beginPath();
    g.roundRect(14, 266, 772, 189, 2);
    g.fill();
    g.fillStyle = "#292823";
    // Code 39 narrow/wide bars, including the start and stop characters.
    const digits: Record<string, number> = { "*": 0x094, "0": 0x034, "1": 0x121, "2": 0x061, "3": 0x160,
      "4": 0x031, "5": 0x130, "6": 0x070, "7": 0x025, "8": 0x124, "9": 0x064 };
    const serial = "0417253806";
    const wideRatio = 3;
    const narrow = 708 / ((serial.length + 2) * (6 + 3 * wideRatio + 1) - 1);
    let x = 46;
    for (const ch of '*' + serial + '*') {
      for (let i = 0; i < 9; i++) {
        const w = (digits[ch] & (1 << (8 - i))) ? wideRatio * narrow : narrow;
        if (i % 2 === 0) g.fillRect(x, 282, w, 102);
        x += w;
      }
      x += narrow;
    }
    g.textAlign = "center";
    g.font = "54px monospace";
    g.fillText(serial, 400, 442);
    g.fillStyle = "#bab8b4";
    g.font = "bold 19px sans-serif";
    g.textAlign = "left";
    g.fillText("LOWER HOUSING", 16, 478);
    g.textAlign = "right";
    g.fillText("ASSEMBLY 04", 784, 478);
  });
}

// All three markings share one small transparent atlas. The offset edges
// catch the light like the low lettering molded into the original shell.
function moldedLegendsTexture() {
  return canvasTexture(512, 256, g => {
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    const lettering = (color: string, offset: number) => {
      g.save();
      g.translate(0, offset);
      g.fillStyle = g.strokeStyle = color;
      g.font = "500 54px sans-serif";
      g.fillText("SLOT-2", 256, 37);
      g.font = "500 38px sans-serif";
      g.fillText("PUSH TO EJECT", 213, 111);
      g.fillText("SLOT-1", 255, 152);
      g.lineWidth = 4.6;
      g.beginPath();
      g.moveTo(383, 169); g.lineTo(383, 127); g.lineTo(424, 127);
      g.lineTo(437, 140); g.lineTo(437, 169); g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(390, 116); g.lineTo(410, 95); g.lineTo(431, 116); g.closePath();
      g.stroke();
      g.font = "500 34px sans-serif";
      g.fillText("5.2V ⎓ IN", 256, 207);
      g.strokeRect(222, 230, 66, 15);
      g.fillRect(242, 233, 27, 5);
      g.beginPath();
      g.arc(206, 238, 8, 0, Math.PI * 2);
      g.moveTo(202, 238); g.lineTo(210, 238);
      g.moveTo(206, 234); g.lineTo(206, 242);
      g.moveTo(310, 238); g.arc(302, 238, 8, 0, Math.PI * 2);
      g.moveTo(298, 238); g.lineTo(306, 238);
      g.stroke();
      g.restore();
    };
    lettering("#706e69", 1.6);
    lettering("#302f30", -1.1);
    lettering("#454344", 0);
  });
}

function moldedLegendsGeometry() {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const patch = (u: number, v: number, width: number, height: number, top: number, bottom: number) => {
    const first = positions.length / 3;
    const columns = 24, rows = 4;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const a = i / columns, b = j / rows;
        const x = X(u) + (a - 0.5) * width, z = Z(v) + (b - 0.5) * height;
        positions.push(x, faceHeight(x, z) + pan + 0.003, z);
        uvs.push(a, 1 - THREE.MathUtils.lerp(top, bottom, b) / 256);
        if (j && i) {
          const k = first + j * (columns + 1) + i;
          indices.push(k - columns - 2, k - 1, k, k - columns - 2, k, k - columns - 1);
        }
      }
    }
  };
  patch(0.498, 0.132, 2.23, 0.45, 0, 77);
  patch(0.493, 0.901, 2.47, 0.54, 80, 178);
  patch(0.287, 0.925, 3.02, 0.48, 180, 256);
  return indexedMesh(positions, indices, uvs);
}

const built = persistentCache("originalDSUnderside");
// The NTR-004 diagram shows a short writing tip and a flat-sided grip. Length and maximum diameter are in cm.
function undersideInserts(preview = false) {
  const turn = (profile: number[][]) => new THREE.LatheGeometry(
    profile.map(([x, r]) => point(r, x)), preview ? 12 : 24).rotateZ(-Math.PI / 2);
  const shaft = turn([[-stylusLength, 0], [-7.48, 0.061], [-7.43, 0.084], [-7.26, 0.097],
    [-7.24, 0.154], [-7.16, 0.169], [-1.34, 0.173]]);
  const grip = turn([[-1.34, 0.173], [-1.30, 0.189], [-1.25, stylusRadius], [-0.075, stylusRadius],
    [-0.022, 0.185], [0, 0.158], [0, 0]]);
  const cap = grip.attributes.position;
  for (let i = 0; i < cap.count; i++) cap.setZ(i, THREE.MathUtils.clamp(cap.getZ(i), -0.157, 0.157));
  grip.computeVertexNormals();
  return { legends: moldedLegendsGeometry(), grip, shaft };
}
export const originalInsertsPart = geometryPart(built, "inserts", undersideInserts);

/** The battery tray depends on the shell height, which is fixed per model. */
export const originalTrayPart = (thickness: number) => geometryPart(built, "tray", () => trayGeometry(thickness), [thickness]);

export function OriginalDSUnderside({ thickness, color, position, controls }: {
  thickness: number; color: THREE.Color; position: [number, number, number]; controls: ConsoleModelProps;
}) {
  const geometry = useGeometryPart(originalTrayPart(thickness));
  const label = useMemo(inventoryLabel, []);
  const materials = useMemo(() => {
    const plastic = (c: THREE.ColorRepresentation, roughness: number, metalness = 0) =>
      new THREE.MeshStandardMaterial({ color: c, roughness, metalness });
    const shell = color;
    const tray = plastic(shell, 0.53), cover = plastic(shell.clone().multiplyScalar(0.94), 0.53);
    for (const mat of [tray, cover]) {
      mat.roughnessMap = surfaceNoise();
      mat.bumpMap = mat.roughnessMap;
      mat.bumpScale = 0.005;
    }
    const materials = [tray, plastic("#141416", 0.79), cover,
      plastic("#161518", 0.85), plastic("#9e8875", 0.49, 0.45), plastic("#252426", 0.66, 0.32),
      plastic("#474647", 0.46), plastic("#3b3a3b", 0.63), plastic(shell.clone().multiplyScalar(1.18), 0.48),
      plastic(shell.clone().multiplyScalar(0.56), 0.64), plastic(shell.clone().multiplyScalar(0.40), 0.52),
      plastic(shell.clone().multiplyScalar(0.42), 0.73)];
    for (const finish of [Finish.Bore, Finish.Well, Finish.BlackSteel]) materials[finish].vertexColors = true;
    materials[Finish.Film].map = label;
    materials[Finish.Film].color.set(0xffffff);
    return materials;
  }, [color, label]);
  const { legends, grip, shaft } = useGeometryPart(originalInsertsPart);
  const legendTexture = useMemo(moldedLegendsTexture, []);
  useEffect(() => () => materials.forEach(m => m.dispose()), [materials]);
  useEffect(() => () => label.dispose(), [label]);
  useEffect(() => () => legendTexture.dispose(), [legendTexture]);
  return <group position={position} rotation={[Math.PI, 0, 0]}>
    <mesh geometry={geometry} material={materials} castShadow receiveShadow />
    <group position={DS_STYLUS_HOLDER} rotation-y={-Math.PI / 2}>
      <SlidingStylus name="Original DS stylus" controls={controls} travel={DS_STYLUS_TRAVEL}
        mouthX={0} grip={grip} shaft={shaft} material={materials[Finish.Groove]} />
    </group>
    <mesh geometry={legends} raycast={NO_RAYCAST}>
      <meshStandardMaterial map={legendTexture} transparent depthWrite={false} roughness={0.58} />
    </mesh>
  </group>;
}
