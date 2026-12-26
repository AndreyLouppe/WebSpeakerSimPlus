// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F10-zone-shapes.md`, written from the spec before the
 * feature exists. Never adjust them to an implementation.
 *
 * AC1 shapes: inside or outside, `d`, `v`, floor, outline, area · AC2 nothing changes without the new
 * fields, and a turned zone in a turned scene · AC3 breaks, steps and cuts · AC4 continue, copy of a
 * slope, group turn, flip and copy.
 *
 * Geometry. F = (xStart, yCenter), depth D = xEnd − xStart, u = (cos a, sin a), n = (−sin a, cos a).
 *   trapezoid, right-angled: world = F + d·u + v·n
 *   sector: d is the distance from F, θ the angle from u, v = θ·d
 *   ring: the center is C = F − R·u, d the distance from C less R, θ the angle from u, v = θ·(R + d)
 * `v` of an arc is read at the radius of the place itself.
 *
 * The names of the contract are declared here and loaded at run time, so that the tests of today's
 * behaviour run before the feature exists.
 */

import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { getDemoPresetById } from '../../src/library/demo-presets.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import {
  copyToOtherSide,
  duplicateObjects,
  flipObjects,
  moveObjects,
  rotateObjects,
  type SceneObjectRef,
} from '../../src/model/group-edit.js';
import {
  evaluateSurfaceListenerZ,
  type AudienceSurface,
  type ProjectScene,
  type VirtualMicInstance,
} from '../../src/model/project-types.js';
import { resolveSectionPlane } from '../../src/model/section-plane.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import { computeToleranceShares } from '../../src/physics/coverage-stats.js';
import { cutAudienceAreas, evaluateLevelProfile } from '../../src/physics/level-profile.js';
import { evaluatePlanGrid, evaluatePointLevels } from '../../src/physics/summation-solver.js';
import { anyScene, forRandom } from './random-scenes.js';
import {
  createReferenceScene,
  createSpeakerMap,
  singleBand,
  type Emitter,
} from './reference-field.js';

vi.setConfig({ testTimeout: 120_000 });

// --- The contract of the spec -------------------------------------------------------------------

interface NewFields {
  readonly orientationDeg?: number;
  readonly shape?: 'right-trapezoid' | 'sector' | 'ring';
  readonly straightSide?: 'left' | 'right';
  readonly sweepDeg?: number;
  readonly innerRadiusM?: number;
  readonly breaks?: readonly { readonly d: number; readonly z: number }[];
}
type Zone = AudienceSurface & NewFields;
interface Xy {
  readonly x: number;
  readonly y: number;
}
interface Shape {
  readonly kind: string;
  readonly orientationDeg: number;
  readonly depthM: number;
  readonly profile: readonly { readonly d: number; readonly z: number }[];
}
interface Plane {
  readonly xM: number;
  readonly yM: number;
  readonly angleDeg: number;
}
interface Cut {
  readonly dStart: number;
  readonly dEnd: number;
  readonly zStart: number;
  readonly zEnd: number;
}
interface ZoneModule {
  resolveZoneShape(zone: Zone): Shape;
  zoneToWorld(zone: Zone, d: number, v: number): Xy;
  worldToZone(zone: Zone, x: number, y: number): { d: number; v: number; isInside: boolean };
  floorHeightAt(zone: Zone, x: number, y: number): number | null;
  outlineOf(zone: Zone, maxErrorM?: number): Xy[];
  areaOf(zone: Zone): number;
  cutZonePieces(plane: Plane, zone: Zone): Cut[];
  continueZone(zone: Zone): Zone;
  copySlope(from: Zone, to: Zone): Zone;
}

const MODULE = '../../src/model/zone-geometry.js';
const load = async (): Promise<ZoneModule> =>
  (await import(/* @vite-ignore */ MODULE)) as ZoneModule;

// --- The reference ------------------------------------------------------------------------------

/** 1 nm, from the spec: the border is inside. */
const ON_BORDER = 1e-9;
/** Height that a piece of a cut may be off, from the contract. */
const PIECE_M = 0.01;

const rad = (deg: number): number => (deg * Math.PI) / 180;

function zone(patch: Partial<Zone> = {}): Zone {
  return {
    id: 'zone',
    name: 'Zone',
    role: 'audience',
    enabled: true,
    xStart: 10,
    xEnd: 20,
    yCenter: 3,
    widthStart: 8,
    widthEnd: 12,
    zStart: 1,
    zEnd: 3,
    earHeightM: 1.6,
    ...patch,
  };
}

/** The shape of a clean zone with a positive depth, worked out here. */
function ref(area: Zone) {
  const depth = area.xEnd - area.xStart;
  const angle = rad(area.orientationDeg ?? 0);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const shape = area.shape ?? 'trapezoid';
  const sweep = rad(area.sweepDeg ?? 90);
  const inner = shape === 'ring' ? (area.innerRadiusM ?? 5) : 0;
  const isArc = shape === 'ring' || shape === 'sector';

  /** Sides of a straight shape at `d`, from the right one to the left one. */
  const sidesAt = (d: number): [number, number] => {
    const width = area.widthStart + ((area.widthEnd - area.widthStart) * d) / depth;
    if (shape !== 'right-trapezoid') return [-width / 2, width / 2];
    const front = area.widthStart / 2;
    return area.straightSide === 'right' ? [-front, width - front] : [front - width, front];
  };
  /** (d, v) to meters along u and n from F. */
  const local = (d: number, v: number): [number, number] => {
    if (!isArc) return [d, v];
    const r = inner + d;
    const theta = r > 0 ? v / r : 0;
    return [r * Math.cos(theta) - inner, r * Math.sin(theta)];
  };
  const fromLocal = (a: number, l: number): Xy => ({
    x: area.xStart + a * cos - l * sin,
    y: area.yCenter + a * sin + l * cos,
  });
  const toWorld = (d: number, v: number): Xy => fromLocal(...local(d, v));
  const toZone = (x: number, y: number): { d: number; v: number; isInside: boolean } => {
    const [dx, dy] = [x - area.xStart, y - area.yCenter];
    const [a, l] = [dx * cos + dy * sin, dy * cos - dx * sin];
    if (!isArc) {
      const [right, left] = sidesAt(a);
      const isInside =
        a >= -ON_BORDER &&
        a <= depth + ON_BORDER &&
        l >= right - ON_BORDER &&
        l <= left + ON_BORDER;
      return { d: a, v: l, isInside };
    }
    const r = Math.hypot(a + inner, l);
    const theta = Math.atan2(l, a + inner);
    const d = r - inner;
    const isInside =
      d >= -ON_BORDER &&
      d <= depth + ON_BORDER &&
      // At the center every direction is the same place
      (r <= ON_BORDER || (Math.abs(theta) - sweep / 2) * r <= ON_BORDER);
    return { d, v: theta * r, isInside };
  };
  /** Floor at `d`; at a step, the higher side. */
  const floor = (d: number): number => {
    const points = [
      { d: 0, z: area.zStart },
      ...[...(area.breaks ?? [])].filter((p) => p.d >= 0 && p.d <= depth).sort((p, q) => p.d - q.d),
      { d: depth, z: area.zEnd },
    ];
    const at = Math.min(depth, Math.max(0, d));
    let best = -Infinity;
    for (let i = 1; i < points.length; i++) {
      const [p, q] = [points[i - 1], points[i]];
      if (at < p.d - ON_BORDER || at > q.d + ON_BORDER) continue;
      if (q.d - p.d <= ON_BORDER) best = Math.max(best, p.z, q.z);
      else best = Math.max(best, p.z + ((q.z - p.z) * (at - p.d)) / (q.d - p.d));
    }
    return best;
  };
  const floorAt = (x: number, y: number): number | null => {
    const at = toZone(x, y);
    return at.isInside ? floor(at.d) : null;
  };
  return { depth, inner, sweep, isArc, sidesAt, local, fromLocal, toWorld, toZone, floor, floorAt };
}

/** Area by counting the middles of a fine raster inside `isInside`. */
function rasterArea(isInside: (x: number, y: number) => boolean, box: number[], step: number) {
  const [xMin, xMax, yMin, yMax] = box;
  let count = 0;
  for (let x = xMin + step / 2; x < xMax; x += step) {
    for (let y = yMin + step / 2; y < yMax; y += step) if (isInside(x, y)) count++;
  }
  return count * step * step;
}

/** Positive when counter-clockwise. */
function signedArea(points: readonly Xy[]): number {
  return (
    points.reduce((sum, p, i) => {
      const q = points[(i + 1) % points.length];
      return sum + p.x * q.y - q.x * p.y;
    }, 0) / 2
  );
}

function segmentDistance(p: Xy, a: Xy, b: Xy): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length2 = dx * dx + dy * dy;
  const t =
    length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Places about every 2 cm along the true border, as separate runs. */
function borderOf(area: Zone): Xy[] {
  const { depth, inner, sweep, isArc, sidesAt, toWorld } = ref(area);
  const run = (length: number, at: (t: number) => Xy): Xy[] => {
    const n = Math.max(1, Math.ceil(length / 0.02));
    return Array.from({ length: n + 1 }, (_, i) => at(i / n));
  };
  if (!isArc) {
    const corners = [
      toWorld(0, sidesAt(0)[0]),
      toWorld(depth, sidesAt(depth)[0]),
      toWorld(depth, sidesAt(depth)[1]),
      toWorld(0, sidesAt(0)[1]),
    ];
    return corners.flatMap((p, i) => {
      const q = corners[(i + 1) % 4];
      return run(Math.hypot(q.x - p.x, q.y - p.y), (t) => ({
        x: p.x + (q.x - p.x) * t,
        y: p.y + (q.y - p.y) * t,
      }));
    });
  }
  const arc = (d: number): Xy[] =>
    run((inner + d) * sweep, (t) => toWorld(d, (t - 0.5) * sweep * (inner + d)));
  // At 360° these two are the same seam
  const side = (sign: number): Xy[] =>
    run(depth, (t) => toWorld(t * depth, (sign * sweep * (inner + t * depth)) / 2));
  return [...arc(depth), ...arc(0), ...side(-1), ...side(1)];
}

/** The outline stays within `limit` of the border, and the border within `limit` of the outline. */
function expectNearBorder(outline: readonly Xy[], area: Zone, limit: number): void {
  const border = borderOf(area);
  // Half a step of the samples
  const slack = 0.0101;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length];
    for (const t of [0, 0.25, 0.5, 0.75]) {
      const at = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      const off = Math.min(...border.map((b) => Math.hypot(b.x - at.x, b.y - at.y)));
      expect(off, `outline point ${i}+${t}`).toBeLessThanOrEqual(limit + slack);
    }
  });
  for (const b of border) {
    let off = Infinity;
    for (let i = 0; i < outline.length && off > limit; i++) {
      off = Math.min(off, segmentDistance(b, outline[i], outline[(i + 1) % outline.length]));
    }
    expect(off, `border at ${b.x}, ${b.y}`).toBeLessThanOrEqual(limit + 1e-6);
  }
}

/**
 * The pieces give the floor of the zone wherever the plane runs through it, and nothing elsewhere.
 * Places within 3 cm of the border or 2 mm of a step are left out: there, rounding decides.
 */
function expectPieces(pieces: readonly Cut[], plane: Plane, area: Zone): void {
  const { floorAt, floor, toZone } = ref(area);
  pieces.forEach((piece, i) => {
    expect(piece.dEnd).toBeGreaterThan(piece.dStart);
    if (i === 0) return;
    const gap = piece.dStart - pieces[i - 1].dEnd;
    // Ordered, and pieces that touch share their end
    expect(gap > 0.01 || Math.abs(gap) < ON_BORDER, `gap ${gap} before piece ${i}`).toBe(true);
  });
  const [ux, uy] = [Math.cos(rad(plane.angleDeg)), Math.sin(rad(plane.angleDeg))];
  const x0 = plane.angleDeg === 0 ? 0 : plane.xM;
  const at = (d: number): Xy => ({ x: x0 + d * ux, y: plane.yM + d * uy });
  const height = (d: number): number | null => {
    const p = at(d);
    return floorAt(p.x, p.y);
  };
  for (let d = -80.0137; d < 80; d += 0.0191) {
    const here = height(d);
    if ((height(d - 0.03) === null) !== (here === null)) continue;
    if ((height(d + 0.03) === null) !== (here === null)) continue;
    const covering = pieces.filter((p) => d >= p.dStart && d <= p.dEnd);
    if (here === null) {
      expect(covering.length, `piece outside the zone at D = ${d}`).toBe(0);
      continue;
    }
    const [before, after] = [d - 0.002, d + 0.002].map((e) => floor(toZone(at(e).x, at(e).y).d));
    if (Math.abs(after - before) > 0.02) continue;
    // As today, a way through the zone shorter than 0.1 m counts as none
    if (covering.length === 0) {
      const run = [-1, 1].map((sign) => {
        let length = 0;
        while (length < 0.11 && height(d + sign * (length + 0.001)) !== null) length += 0.001;
        return length;
      });
      if (run[0] + run[1] < 0.102) continue;
    }
    expect(covering.length, `pieces at D = ${d}`).toBe(1);
    const [p] = covering;
    const z = p.zStart + ((p.zEnd - p.zStart) * (d - p.dStart)) / (p.dEnd - p.dStart);
    expect(Math.abs(z - here), `floor at D = ${d}: ${z}, not ${here}`).toBeLessThanOrEqual(
      PIECE_M + 1e-6,
    );
  }
}

/** Runs of pieces that touch, as [from, to]. */
function groupsOf(pieces: readonly Cut[]): [number, number][] {
  const groups: [number, number][] = [];
  for (const { dStart, dEnd } of pieces) {
    const last = groups.at(-1);
    if (last && dStart - last[1] < 1e-6) last[1] = dEnd;
    else groups.push([dStart, dEnd]);
  }
  return groups;
}

function expectAt(actual: Xy, expected: Xy, digits = 6, what = ''): void {
  expect(actual.x, `${what} x`).toBeCloseTo(expected.x, digits);
  expect(actual.y, `${what} y`).toBeCloseTo(expected.y, digits);
}

/** Today's rule for the height of ears, written again here. */
function todaysEarZ(area: AudienceSurface, x: number, y: number): number | null {
  if (!area.enabled) return null;
  if (x < Math.min(area.xStart, area.xEnd) || x > Math.max(area.xStart, area.xEnd)) return null;
  const span = area.xEnd - area.xStart;
  const share = Math.abs(span) > 1e-9 ? (x - area.xStart) / span : 0;
  const width = area.widthStart + (area.widthEnd - area.widthStart) * share;
  if (Math.abs(y - area.yCenter) > Math.max(0, width / 2)) return null;
  return area.zStart + (area.zEnd - area.zStart) * share + area.earHeightM;
}

/** Today's layout of one axis of a map. */
function axis(min: number, max: number, stepM: number): number[] {
  const count = Math.max(2, Math.floor((max - min) / stepM) + 1);
  return Array.from({ length: count }, (_, i) => min + (i / (count - 1)) * (max - min));
}

const speakers = createSpeakerMap();
const EMITTERS: Emitter[] = [
  { id: 'left', position: { x: 0, y: 4, z: 4 } },
  { id: 'right', position: { x: 0, y: -4, z: 4 } },
  { id: 'back', position: { x: -2, y: 1, z: 2 }, gainDb: -3, delayMs: 3 },
];
const PLAN = { xMin: -4, xMax: 28, yMin: -12, yMax: 12 };

function scene(surfaces: Zone[], frequencyHz = 500, plan = PLAN): ProjectScene {
  const base = createReferenceScene({
    emitters: EMITTERS,
    band: singleBand(frequencyHz),
    plan,
    section: { xMin: -30, xMax: 40, zMin: 0, zMax: 10, sliceYM: 0 },
  });
  return { ...base, surfaces };
}

// --- AC1 ----------------------------------------------------------------------------------------

it('F10: the raster and the reference give known answers', () => {
  const square = (x: number, y: number): boolean => x >= 0 && x <= 3 && y >= 0 && y <= 2;
  expect(rasterArea(square, [-1, 4, -1, 3], 0.05)).toBeCloseTo(6, 6);
  // Quarter of a disc of radius 10: 25π
  const quarter = ref(zone({ shape: 'sector', xStart: 0, xEnd: 10, yCenter: 0 }));
  const counted = rasterArea(
    (x, y) => quarter.toZone(x, y).isInside,
    [-0.013, 10, -8.007, 8],
    0.05,
  );
  expect(Math.abs(counted - 25 * Math.PI)).toBeLessThan(0.3);
  // At 90° the front point (10, 3) has its depth along +Y and its left along −X
  expectAt(ref(zone({ orientationDeg: 90 })).toWorld(4, 1), { x: 9, y: 7 });
});

type Probe = [d: number, side: number];
interface Case {
  readonly name: string;
  readonly patch: Partial<Zone>;
  readonly kind: string;
  /** Straight shapes: (d, v). Arcs: (d, θ in degrees). */
  readonly inside: Probe[];
  readonly outside: Probe[];
  readonly border: Probe[];
  readonly areaM2: number;
  /** Corners of the outline in its order, the front right one first; (d, v) or (d, θ). */
  readonly corners: Probe[];
}

// All at F = (10, 3), depth 10, floor 1 + d/5. Front width 8, back width 12
const CASES: Case[] = [
  {
    name: 'trapezoid',
    patch: {},
    kind: 'trapezoid',
    // Half width 4 + d/5
    inside: [
      [0.5, 0],
      [5, 4.9],
      [5, -4.9],
      [9.5, 5.8],
    ],
    outside: [
      [5, 5.1],
      [5, -5.1],
      [-0.1, 0],
      [10.1, 0],
    ],
    border: [
      [0, 0],
      [5, 5],
      [5, -5],
      [10, 6],
      [10, -6],
      [0, 4],
    ],
    areaM2: 100,
    corners: [
      [0, -4],
      [10, -6],
      [10, 6],
      [0, 4],
    ],
  },
  {
    name: 'right-angled, left side straight',
    patch: { shape: 'right-trapezoid' },
    kind: 'right-trapezoid',
    // v from −4 − 2d/5 to 4
    inside: [
      [5, 3.9],
      [5, -5.9],
      [9.5, -7.7],
    ],
    outside: [
      [5, 4.1],
      [5, -6.1],
      [9.5, 4.1],
      [10.1, 0],
    ],
    border: [
      [5, 4],
      [5, -6],
      [10, 4],
      [10, -8],
      [0, -4],
    ],
    areaM2: 100,
    corners: [
      [0, -4],
      [10, -8],
      [10, 4],
      [0, 4],
    ],
  },
  {
    name: 'right-angled, right side straight',
    patch: { shape: 'right-trapezoid', straightSide: 'right' },
    kind: 'right-trapezoid',
    inside: [
      [5, -3.9],
      [5, 5.9],
      [9.5, 7.7],
    ],
    outside: [
      [5, -4.1],
      [5, 6.1],
      [9.5, -4.1],
      [-0.1, 0],
    ],
    border: [
      [5, -4],
      [5, 6],
      [10, -4],
      [10, 8],
      [0, 4],
    ],
    areaM2: 100,
    corners: [
      [0, -4],
      [10, -4],
      [10, 8],
      [0, 4],
    ],
  },
  {
    name: 'sector of 90°',
    patch: { shape: 'sector' },
    kind: 'sector',
    inside: [
      [5, 0],
      [5, 44],
      [5, -44],
      [9.9, 0],
      [1, 30],
    ],
    outside: [
      [5, 46],
      [5, -46],
      [10.1, 0],
      [5, 180],
      [9.9, 90],
    ],
    border: [
      [0, 0],
      [10, 0],
      [5, 45],
      [5, -45],
      [10, 45],
    ],
    areaM2: 25 * Math.PI,
    corners: [
      [0, 0],
      [10, -45],
      [10, 45],
    ],
  },
  {
    name: 'sector of 240°',
    patch: { shape: 'sector', sweepDeg: 240 },
    kind: 'sector',
    inside: [
      [5, 100],
      [5, -119],
      [9.9, 0],
    ],
    outside: [
      [5, 121],
      [5, -121],
      [5, 180],
      [10.1, 100],
    ],
    border: [
      [5, 120],
      [10, -120],
    ],
    areaM2: (200 * Math.PI) / 3,
    corners: [
      [0, 0],
      [10, -120],
      [10, 120],
    ],
  },
  {
    name: 'ring of 90°, inner radius 5',
    patch: { shape: 'ring' },
    kind: 'ring',
    inside: [
      [0.1, 0],
      [5, 44],
      [5, -44],
      [9.9, 0],
    ],
    outside: [
      [-0.1, 0],
      [10.1, 0],
      [5, 46],
      [5, -46],
      [5, 180],
    ],
    border: [
      [0, 0],
      [10, 0],
      [0, 45],
      [10, -45],
      [5, 45],
    ],
    // (90°/2)·(15² − 5²)
    areaM2: 50 * Math.PI,
    corners: [
      [0, -45],
      [10, -45],
      [10, 45],
      [0, 45],
    ],
  },
  {
    name: 'ring of 360°, inner radius 5',
    patch: { shape: 'ring', sweepDeg: 360 },
    kind: 'ring',
    inside: [
      [5, 0],
      [5, 135],
      [5, -135],
      [5, 179.5],
    ],
    outside: [
      [-0.1, 0],
      [10.1, 180],
      [-1, 90],
    ],
    border: [
      [5, 180],
      [0, 90],
      [10, -90],
    ],
    areaM2: 200 * Math.PI,
    corners: [],
  },
];

/** A probe as (d, v). */
function probe(area: Zone, [d, side]: Probe): [number, number] {
  const { isArc, inner } = ref(area);
  return [d, isArc ? rad(side) * (inner + d) : side];
}

/** Meters along u and n of a probe, by hand. */
function byHand(area: Zone, [d, side]: Probe): [number, number] {
  if (area.shape === 'sector') return [d * Math.cos(rad(side)), d * Math.sin(rad(side))];
  if (area.shape !== 'ring') return [d, side];
  return [(5 + d) * Math.cos(rad(side)) - 5, (5 + d) * Math.sin(rad(side))];
}

const COS30 = Math.sqrt(3) / 2;
/** F = (10, 3) and (a, l) along u and n, at each angle. */
const AT: [number, (a: number, l: number) => Xy][] = [
  [0, (a, l) => ({ x: 10 + a, y: 3 + l })],
  [30, (a, l) => ({ x: 10 + a * COS30 - l / 2, y: 3 + a / 2 + l * COS30 })],
  [-90, (a, l) => ({ x: 10 + l, y: 3 - a })],
  [180, (a, l) => ({ x: 10 - a, y: 3 - l })],
];

describe.each(CASES)('F10 AC1: $name', (c) => {
  it.each(AT)('at %s°: inside or outside, d, v and floor', async (orientationDeg, at) => {
    const { floorHeightAt, worldToZone, zoneToWorld } = await load();
    const area = zone({ ...c.patch, orientationDeg });
    const all = [
      ...c.inside.map((p) => [p, true] as const),
      ...c.border.map((p) => [p, true] as const),
      ...c.outside.map((p) => [p, false] as const),
    ];
    for (const [p, isInside] of all) {
      const what = `(${p.join(', ')})`;
      const point = at(...byHand(area, p));
      const [d, v] = probe(area, p);
      const found = worldToZone(area, point.x, point.y);
      expect(found.isInside, what).toBe(isInside);
      const floor = floorHeightAt(area, point.x, point.y);
      const ears = evaluateSurfaceListenerZ(area, point.x, point.y);
      if (!isInside) {
        expect(floor, what).toBeNull();
        expect(ears, what).toBeNull();
        continue;
      }
      expect(floor, what).toBeCloseTo(1 + d / 5, 6);
      expect(ears, what).toBeCloseTo(1 + d / 5 + 1.6, 6);
      expect(found.d, what).toBeCloseTo(d, 6);
      // Straight behind the center of a full circle, +180° and −180° are one place
      if (Math.abs(p[1]) !== 180 || !ref(area).isArc) expect(found.v, what).toBeCloseTo(v, 6);
      // zoneToWorld takes the same (d, v) back to the place
      expectAt(zoneToWorld(area, d, v), point, 6, what);
    }
  });

  it.each(AT)('at %s°: outline and area', async (orientationDeg, at) => {
    const { outlineOf, areaOf } = await load();
    const area = zone({ ...c.patch, orientationDeg });
    expect(areaOf(area)).toBeCloseTo(c.areaM2, 6);
    const outline = outlineOf(area);
    expect(signedArea(outline), 'counter-clockwise').toBeGreaterThan(0);
    // 2 cm along a border of about 100 m at most
    const perimeter = 2 * Math.PI * 15 + 2 * Math.PI * 5 + 20;
    expect(Math.abs(signedArea(outline) - areaOf(area))).toBeLessThan(0.02 * perimeter);
    expectNearBorder(outline, area, 0.02);
    let from = 0;
    c.corners.forEach((corner, i) => {
      const expected = at(...byHand(area, corner));
      const found = outline.findIndex(
        (p, k) => k >= from && Math.hypot(p.x - expected.x, p.y - expected.y) < 1e-6,
      );
      expect(found, `corner ${i} in order`).toBeGreaterThanOrEqual(0);
      if (i === 0) expect(found, 'the front right corner comes first').toBe(0);
      from = found + 1;
    });
  });

  it('has the area and the mask of a raster counted by the reference', async () => {
    const { areaOf } = await load();
    const area = zone({ ...c.patch, orientationDeg: 30 });
    const { toZone } = ref(area);
    const isInside = (x: number, y: number): boolean => toZone(x, y).isInside;
    // A step of 5 cm along a border of 150 m is wrong by less than 1 m²
    expect(Math.abs(areaOf(area) - rasterArea(isInside, [-10, 30, -18, 24], 0.05))).toBeLessThan(1);
    const plan = { xMin: -10.013, xMax: 29.987, yMin: -18.017, yMax: 23.983 };
    const grid = evaluatePlanGrid(scene([area], 100, plan), speakers, 1);
    const [xs, ys] = [axis(plan.xMin, plan.xMax, 1), axis(plan.yMin, plan.yMax, 1)];
    const mask = ys.flatMap((y) => xs.map((x) => (isInside(x, y) ? 1 : 0)));
    expect(Array.from(grid.surfaceMask)).toEqual(mask);
  });
});

describe('F10 AC1: the resolved shape and damaged values', () => {
  it.each(CASES)('$name has its kind, direction, depth and profile', async (c) => {
    const { resolveZoneShape } = await load();
    const shape = resolveZoneShape(zone({ ...c.patch, orientationDeg: 30 }));
    expect(shape).toMatchObject({ kind: c.kind, orientationDeg: 30, depthM: 10 });
    expect(shape.profile).toMatchObject([
      { d: 0, z: 1 },
      { d: 10, z: 3 },
    ]);
  });

  it('lists the breaks within the depth by d, and keeps the others in the zone', async () => {
    const { resolveZoneShape } = await load();
    const breaks = [
      { d: 11, z: 9 },
      { d: 7, z: 2 },
      { d: -1, z: 9 },
      { d: 4, z: 1 },
    ];
    const area = zone({ breaks: [...breaks] });
    expect(resolveZoneShape(area).profile).toMatchObject([
      { d: 0, z: 1 },
      { d: 4, z: 1 },
      { d: 7, z: 2 },
      { d: 10, z: 3 },
    ]);
    expect(area.breaks).toEqual(breaks);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ...[NaN, Infinity, '30', null].map(
      (v): [string, Record<string, unknown>, Record<string, unknown>] => [
        `orientation ${String(v)}`,
        { orientationDeg: v },
        {},
      ],
    ),
    ['unknown shape', { shape: 'circle' }, {}],
    ['number as shape', { shape: 42 }, {}],
    [
      'unknown straight side',
      { shape: 'right-trapezoid', straightSide: 'up' },
      { shape: 'right-trapezoid', straightSide: 'left' },
    ],
    ...[NaN, 0, -10, 400, '120'].map(
      (v): [string, Record<string, unknown>, Record<string, unknown>] => [
        `sweep ${JSON.stringify(v)}`,
        { shape: 'sector', sweepDeg: v },
        { shape: 'sector', sweepDeg: 90 },
      ],
    ),
    ...[NaN, 0, -1, '8'].map((v): [string, Record<string, unknown>, Record<string, unknown>] => [
      `inner radius ${JSON.stringify(v)}`,
      { shape: 'ring', innerRadiusM: v },
      { shape: 'ring', innerRadiusM: 5 },
    ]),
    ['a sector has no inner radius', { shape: 'sector', innerRadiusM: 8 }, { shape: 'sector' }],
    ['breaks that are no list', { breaks: 'steps' }, {}],
    ['damaged breaks', { breaks: [null, { d: NaN, z: 9 }, { d: 5 }, { d: '5', z: 9 }] }, {}],
    [
      'breaks outside the depth',
      {
        breaks: [
          { d: -0.1, z: 9 },
          { d: 10.1, z: 9 },
        ],
      },
      {},
    ],
  ])('%s counts as absent', async (_name, damaged, clean) => {
    const { outlineOf, areaOf, floorHeightAt } = await load();
    const [a, b] = [zone(damaged as Partial<Zone>), zone(clean as Partial<Zone>)];
    expect(outlineOf(a)).toEqual(outlineOf(b));
    expect(areaOf(a)).toBe(areaOf(b));
    for (const [x, y] of [
      [11, 3],
      [15, 5],
      [18, 1],
      [25, 3],
    ]) {
      expect(floorHeightAt(a, x, y)).toBe(floorHeightAt(b, x, y));
    }
  });

  it.each([
    ['no depth', { xEnd: 10 }],
    ['negative depth', { xEnd: 4 }],
  ])('a zone with %s counts as today, as a trapezoid', async (_name, patch) => {
    const { floorHeightAt, resolveZoneShape } = await load();
    const area = zone({ ...patch, shape: 'ring', sweepDeg: 200 });
    expect(resolveZoneShape(area).kind).toBe('trapezoid');
    for (let x = 3; x <= 12; x += 0.5) {
      for (let y = -4; y <= 10; y += 0.5) {
        const ears = todaysEarZ(area, x, y);
        const floor = floorHeightAt(area, x, y);
        expect(evaluateSurfaceListenerZ(area, x, y), `${x}, ${y}`).toBe(ears);
        if (ears === null) expect(floor, `${x}, ${y}`).toBeNull();
        else expect(floor, `${x}, ${y}`).toBeCloseTo(ears - 1.6, 9);
      }
    }
  });
});

// --- AC2 ----------------------------------------------------------------------------------------

/** A zone as saved before the feature, also backwards or without depth, and places around it. */
const tenths = (min: number, max: number): fc.Arbitrary<number> =>
  fc.integer({ min: min * 10, max: max * 10 }).map((n) => n / 10);
const oldZone = fc
  .record({
    xStart: tenths(0, 10),
    depth: tenths(-10, 10),
    yCenter: tenths(-5, 5),
    widthStart: tenths(0, 12),
    widthEnd: tenths(0, 12),
    zStart: tenths(0, 3),
    zEnd: tenths(0, 3),
  })
  .map(({ depth, ...rest }) => zone({ ...rest, xEnd: rest.xStart + depth }));

const NEW_KEYS = ['orientationDeg', 'shape', 'straightSide', 'sweepDeg', 'innerRadiusM', 'breaks'];

describe('F10 AC2: nothing changes without the new fields', () => {
  it('keeps today’s figures of the theater preset', () => {
    const theater: ProjectScene = {
      ...getDemoPresetById('theater-raked-balcony').createScene(),
      broadbandPrecision: 1,
    };
    const grid = evaluatePlanGrid(theater, getBuiltinSpeakerMap(), 3);
    expect([grid.cols, grid.rows]).toEqual([12, 7]);
    expect(Array.from(grid.surfaceMask).join('')).toBe(
      '000000000000000111111110020111111110020111111110020111111110000111111110000000000000',
    );
    // Taken before the feature; 0.002 dB covers the rounding of the figures and of float32
    for (const [cell, db] of [
      [0, 93.229],
      [16, 103.609],
      [29, 102.651],
      [40, 106.075],
      [57, 100.989],
      [83, 94.734],
    ]) {
      expect(Math.abs(grid.splDb[cell] - db), `cell ${cell}`).toBeLessThan(0.002);
    }
    expect(grid.stats.audienceSampleCount).toBe(40);
    expect(grid.stats.meanAudienceSplDb).toBeCloseTo(101.2119, 2);
    expect(grid.stats.minAudienceSplDb).toBeCloseTo(95.9451, 2);
    expect(grid.stats.maxAudienceSplDb).toBeCloseTo(106.0748, 2);
    expect(grid.stats.stdDevAudienceDb).toBeCloseTo(2.6096, 2);
    expect(grid.stats.homogeneityPlusMinus3DbPercent).toBeCloseTo(70, 9);
    const cuts = cutAudienceAreas(theater);
    expect(cuts.map((c) => c.surfaceId)).toEqual(['surf-orchestra', 'surf-balcony']);
    const figures = cuts.flatMap((c) => [c.xStart, c.xEnd, c.zStart, c.zEnd]);
    [2, 24, 1.2, 3.8, 15, 26, 6, 8.2].forEach((value, i) => {
      // The border is inside by 1 nm, so an end may move by as much
      expect(figures[i]).toBeCloseTo(value, 8);
    });
  });

  it('saves no new field, and keeps those that are there', () => {
    const theater = getDemoPresetById('theater-raked-balcony').createScene();
    const saved = serializeProjectBundle(theater, DEFAULT_COLORMAP_CONFIG, []);
    const { surfaces } = (JSON.parse(saved) as { scene: ProjectScene }).scene;
    expect(surfaces).toStrictEqual(theater.surfaces);
    for (const key of NEW_KEYS) expect(saved).not.toContain(`"${key}"`);
    const fields: NewFields = {
      orientationDeg: -30,
      shape: 'ring',
      straightSide: 'right',
      sweepDeg: 120,
      innerRadiusM: 7,
      breaks: [{ d: 4, z: 1.5 }],
    };
    const turned = scene([zone(fields)]);
    const text = serializeProjectBundle(turned, DEFAULT_COLORMAP_CONFIG, []);
    expect(deserializeProjectBundle(text).scene.surfaces[0]).toMatchObject(fields);
  });

  it('keeps today’s ear heights on random zones', async () => {
    await forRandom(fc.tuple(oldZone, tenths(-12, 22), tenths(-12, 12)), ([area, x, y]) => {
      expect(evaluateSurfaceListenerZ(area, x, y)).toBe(todaysEarZ(area, x, y));
    });
  });

  it('gives the floor and the cut of today on random projects', async () => {
    const { floorHeightAt, cutZonePieces } = await load();
    const places = fc.array(fc.tuple(tenths(-10, 60), tenths(-30, 30)), {
      minLength: 20,
      maxLength: 20,
    });
    await forRandom(fc.tuple(anyScene, places), ([project, points]) => {
      for (const area of project.surfaces) {
        for (const [x, y] of points) {
          const on = { ...area, enabled: true };
          const ears = todaysEarZ(on, x, y);
          // Within 10 nm of the border, today's rounding and the 1 nm of the spec may differ
          const isAtBorder = [-1e-8, 1e-8].some((e) =>
            [todaysEarZ(on, x + e, y), todaysEarZ(on, x, y + e)].some(
              (near) => (near === null) !== (ears === null),
            ),
          );
          if (isAtBorder) continue;
          const floor = floorHeightAt(area, x, y);
          if (ears === null) expect(floor).toBeNull();
          else expect(floor).toBeCloseTo(ears - area.earHeightM, 9);
        }
        const plane = { xM: 0, yM: project.sectionBounds.sliceYM, angleDeg: 0 };
        expectPieces(cutZonePieces(plane, area), plane, area);
      }
    });
  });

  it('takes orientation 0 and an empty list of breaks as absent', () => {
    const plain = zone({ xStart: 2, yCenter: 0 });
    const [a, b] = [plain, { ...plain, orientationDeg: 0, breaks: [] }].map((area) => {
      const project = scene([area]);
      const grid = evaluatePlanGrid(project, speakers, 1);
      return { grid, cuts: cutAudienceAreas(project) };
    });
    expect(b.grid.splDb).toEqual(a.grid.splDb);
    expect(b.grid.surfaceMask).toEqual(a.grid.surfaceMask);
    expect(b.grid.stats).toEqual(a.grid.stats);
    expect(b.cuts).toEqual(a.cuts);
  });
});

describe('F10 AC2: a turned zone in a scene turned with it', () => {
  const SQUARE = { xMin: -24, xMax: 24, yMin: -24, yMax: 24 };

  /** Zone and sources turned by `angle` about the origin; the front of the zone starts at (4.13, 0). */
  const turned = (patch: Partial<Zone>, angle: number): ProjectScene => {
    const [cos, sin] = [Math.cos(rad(angle)), Math.sin(rad(angle))];
    // No side lies along a row of the grid, where all its cells would be on the border
    const [x, y] = [4.13 * cos, 4.13 * sin];
    const area = zone({
      xStart: x,
      xEnd: x + 15.9,
      yCenter: y,
      widthStart: 8.14,
      widthEnd: 16.02,
      orientationDeg: angle,
      ...patch,
    });
    const base = scene([area], 100, SQUARE);
    return {
      ...base,
      pointSources: base.pointSources.map((s) => ({
        ...s,
        position: {
          x: s.position.x * cos - s.position.y * sin,
          y: s.position.x * sin + s.position.y * cos,
          z: s.position.z,
        },
      })),
    };
  };
  const figures = (project: ProjectScene) => {
    const grid = evaluatePlanGrid(project, speakers, 0.5);
    const mean = grid.stats.meanAudienceSplDb;
    return { grid, shares: computeToleranceShares(grid.splDb, grid.surfaceMask, mean, 3) };
  };

  it.each<[string, Partial<Zone>]>([
    ['trapezoid', {}],
    ['right-angled', { shape: 'right-trapezoid', straightSide: 'right' }],
    ['ring', { shape: 'ring', sweepDeg: 70 }],
    ['sector with a break', { shape: 'sector', sweepDeg: 80, breaks: [{ d: 6, z: 1 }] }],
  ])('%s: same levels, mean and shares', async (_name, patch) => {
    const flat = figures(turned(patch, 0));
    // A quarter turn lays the grid onto itself: cell (x, y) goes to (−y, x)
    const quarter = figures(turned(patch, 90));
    const n = flat.grid.cols;
    expect(flat.grid.stats.audienceSampleCount).toBeGreaterThan(100);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const [i, k] = [r * n + c, c * n + (n - 1 - r)];
        expect(quarter.grid.surfaceMask[k]).toBe(flat.grid.surfaceMask[i]);
        if (flat.grid.surfaceMask[i]) {
          expect(Math.abs(quarter.grid.splDb[k] - flat.grid.splDb[i])).toBeLessThan(0.001);
        }
      }
    }
    expect(quarter.shares).toEqual(flat.shares);
    // At 37° the cells fall elsewhere: within 0.15 dB, 2 % of the places and 2 points of a share
    const other = figures(turned(patch, 37));
    const { audienceSampleCount: count, meanAudienceSplDb: mean } = flat.grid.stats;
    expect(Math.abs(other.grid.stats.audienceSampleCount / count - 1)).toBeLessThan(0.02);
    expect(Math.abs(other.grid.stats.meanAudienceSplDb - mean)).toBeLessThan(0.15);
    expect(Math.abs(other.shares.withinPercent - flat.shares.withinPercent)).toBeLessThan(2);
    expect(Math.abs(other.shares.louderPercent - flat.shares.louderPercent)).toBeLessThan(2);
  });
});

// --- AC3 ----------------------------------------------------------------------------------------

describe('F10 AC3: breaks and steps', () => {
  // Front at X = 2, depth 20: flat for 6 m, a step of 0.5 m, up to 0.98 at 12 m, up to 3 at the back
  const terrace = zone({
    xStart: 2,
    xEnd: 22,
    yCenter: 0,
    widthStart: 10,
    widthEnd: 10,
    zStart: 0,
    zEnd: 3,
    breaks: [
      { d: 6, z: 0 },
      { d: 6, z: 0.5 },
      { d: 12, z: 0.98 },
    ],
  });
  // [d, floor], by hand
  const HEIGHTS = [
    [0, 0],
    [3, 0],
    [5.999, 0],
    [6, 0.5],
    [9, 0.74],
    [12, 0.98],
    [16, 1.99],
    [20, 3],
  ];

  it('gives the floor by hand, flat then sloped', async () => {
    const { floorHeightAt } = await load();
    for (const [d, z] of HEIGHTS) {
      expect(floorHeightAt(terrace, 2 + d, 1), `d = ${d}`).toBeCloseTo(z, 6);
      expect(evaluateSurfaceListenerZ(terrace, 2 + d, 1), `d = ${d}`).toBeCloseTo(z + 1.6, 6);
    }
    const slope = zone({ ...terrace, breaks: [{ d: 6, z: 0 }] });
    expect(floorHeightAt(slope, 5, 0)).toBeCloseTo(0, 6);
    expect(floorHeightAt(slope, 15, 0)).toBeCloseTo((3 * 7) / 14, 6);
  });

  it('gives the higher side at a step down', async () => {
    const { floorHeightAt } = await load();
    const down = zone({
      ...terrace,
      zStart: 1,
      breaks: [
        { d: 6, z: 1 },
        { d: 6, z: 0.2 },
      ],
    });
    expect(floorHeightAt(down, 8, 0)).toBeCloseTo(1, 6);
    expect(floorHeightAt(down, 8.001, 0)).toBeCloseTo(0.2 + (2.8 * 0.001) / 14, 6);
    expect(evaluateSurfaceListenerZ(down, 8, 0)).toBeCloseTo(2.6, 6);
  });

  it.each([0, 30])('has these ear heights on the map at %s°', (orientationDeg) => {
    const area = { ...terrace, orientationDeg };
    const project = scene([area], 1000);
    const grid = evaluatePlanGrid(project, speakers, 1);
    const { floorAt } = ref(area);
    const points = axis(PLAN.yMin, PLAN.yMax, 1).flatMap((y) =>
      axis(PLAN.xMin, PLAN.xMax, 1).map((x) => {
        const floor = floorAt(x, y);
        return { x, y, z: floor === null ? project.defaultListenerHeightM : floor + 1.6 };
      }),
    );
    const expected = evaluatePointLevels(project, speakers, points);
    points.forEach((p, i) => {
      expect(Math.abs(grid.splDb[i] - expected[i]), `at ${p.x}, ${p.y}`).toBeLessThan(0.01);
    });
  });

  it('cuts it into lines that meet at the step', async () => {
    const { cutZonePieces } = await load();
    const plane = { xM: 0, yM: 0, angleDeg: 0 };
    const pieces = cutZonePieces(plane, terrace);
    expectPieces(pieces, plane, terrace);
    const before = pieces.find((p) => Math.abs(p.dEnd - 8) < 1e-6);
    const after = pieces.find((p) => Math.abs(p.dStart - 8) < 1e-6);
    expect(before?.zEnd).toBeCloseTo(0, 6);
    expect(after?.zStart).toBeCloseTo(0.5, 6);
    expect(groupsOf(pieces)).toHaveLength(1);
  });

  it('draws the same pieces in the levels against distance', async () => {
    const { cutZonePieces } = await load();
    const project = scene([terrace], 1000);
    const pieces = cutZonePieces(resolveSectionPlane(project), terrace);
    const { areas } = evaluateLevelProfile(project, speakers);
    expect(areas).toHaveLength(pieces.length);
    areas.forEach((area, i) => {
      const piece = pieces[i];
      expect(area.surfaceId).toBe('zone');
      expect(area.xStart).toBeCloseTo(piece.dStart, 6);
      expect(area.xEnd).toBeCloseTo(piece.dEnd, 6);
      expect(area.zStart).toBeCloseTo(piece.zStart + 1.6, 6);
      expect(area.zEnd).toBeCloseTo(piece.zEnd + 1.6, 6);
      const points = Array.from(area.xM, (d, k) => {
        const t = k / (area.xM.length - 1);
        return { x: d, y: 0, z: area.zStart + (area.zEnd - area.zStart) * t };
      });
      const expected = evaluatePointLevels(project, speakers, points);
      expected.forEach((db, k) => expect(Math.abs(area.allDb[k] - db)).toBeLessThan(0.01));
    });
  });

  // Ring at F = (10, 0), inner radius 5 around (5, 0), depth 10, half circle, floor d/5
  const ring = zone({
    shape: 'ring',
    sweepDeg: 180,
    yCenter: 0,
    zStart: 0,
    zEnd: 2,
  });

  it('cuts a ring that the line crosses twice into two groups', async () => {
    const { cutZonePieces } = await load();
    // The line X = 8 is 3 m in front of the center: radius 5 to 15 gives |y| from 4 to √216
    const plane = { xM: 8, yM: 0, angleDeg: 90 };
    const pieces = cutZonePieces(plane, ring);
    expectPieces(pieces, plane, ring);
    const groups = groupsOf(pieces);
    expect(groups).toHaveLength(2);
    // 2 cm, the allowance of an outline
    [-Math.sqrt(216), -4, 4, Math.sqrt(216)].forEach((d, i) => {
      expect(Math.abs(groups.flat()[i] - d)).toBeLessThan(0.02);
    });
  });

  it('cuts nothing where the line misses the ring', async () => {
    const { cutZonePieces } = await load();
    for (const plane of [
      { xM: 4, yM: 0, angleDeg: 90 },
      { xM: 0, yM: 16, angleDeg: 0 },
      { xM: -10, yM: 0, angleDeg: 90 },
    ]) {
      expect(cutZonePieces(plane, ring), JSON.stringify(plane)).toEqual([]);
    }
    expect(
      cutZonePieces(
        { xM: 0, yM: 3, angleDeg: 0 },
        zone({ widthStart: 0, widthEnd: 0, yCenter: 0 }),
      ),
    ).toEqual([]);
  });

  it('cuts along the middle, once through a half ring and twice through a full one', async () => {
    const { cutZonePieces } = await load();
    const plane = { xM: 0, yM: 0, angleDeg: 0 };
    const half = cutZonePieces(plane, ring);
    expectPieces(half, plane, ring);
    expect(groupsOf(half)).toHaveLength(1);
    expect(half[0].dStart).toBeCloseTo(10, 6);
    expect(half[0].zStart).toBeCloseTo(0, 6);
    expect(half.at(-1)?.dEnd).toBeCloseTo(20, 6);
    expect(half.at(-1)?.zEnd).toBeCloseTo(2, 6);
    const full = { ...ring, sweepDeg: 360 };
    const both = cutZonePieces(plane, full);
    expectPieces(both, plane, full);
    expect(groupsOf(both)).toHaveLength(2);
  });

  it.each<[string, Partial<Zone>, Plane]>([
    ['turned terrace, across', { orientationDeg: 30 }, { xM: 8, yM: 2, angleDeg: -75 }],
    [
      'turned ring with a step',
      { shape: 'ring', orientationDeg: -40 },
      { xM: 9, yM: 0, angleDeg: 20 },
    ],
    ['sector', { shape: 'sector', sweepDeg: 250 }, { xM: 0, yM: 4, angleDeg: 0 }],
    [
      'right-angled',
      { shape: 'right-trapezoid', orientationDeg: 160 },
      { xM: -5, yM: 0, angleDeg: 10 },
    ],
  ])('%s: the pieces follow the floor', async (_name, patch, plane) => {
    const { cutZonePieces } = await load();
    const area = { ...terrace, ...patch };
    const pieces = cutZonePieces(plane, area);
    expect(pieces.length).toBeGreaterThan(0);
    expectPieces(pieces, plane, area);
  });

  it('gives an attached section the direction of the zone', () => {
    const project = scene([{ ...terrace, orientationDeg: 30 }]);
    const attached = {
      ...project,
      sectionBounds: { ...project.sectionBounds, attachedTo: { kind: 'zone', id: 'zone' } },
    } as ProjectScene;
    const plane = resolveSectionPlane(attached);
    expect(plane.angleDeg).toBeCloseTo(30, 6);
    // The line runs through the front point (2, 0)
    const offM = (0 - plane.yM) * Math.cos(rad(30)) - (2 - plane.xM) * Math.sin(rad(30));
    expect(offM).toBeCloseTo(0, 6);
  });
});

// --- AC4 ----------------------------------------------------------------------------------------

describe('F10 AC4: continue behind and copy of a slope', () => {
  // The front corners of the new zone are the back corners of the old one. (d, v) or (d, θ)
  it.each<[string, Partial<Zone>, string, Probe[], Probe]>([
    [
      'trapezoid',
      {},
      'trapezoid',
      [
        [10, -6],
        [10, 6],
      ],
      [10, 0],
    ],
    [
      'right-angled',
      { shape: 'right-trapezoid' },
      '',
      [
        [10, -8],
        [10, 4],
      ],
      [10, -2],
    ],
    [
      'sector',
      { shape: 'sector' },
      'ring',
      [
        [10, -45],
        [10, 45],
      ],
      [10, 0],
    ],
    [
      'ring',
      { shape: 'ring' },
      'ring',
      [
        [10, -45],
        [10, 45],
      ],
      [10, 0],
    ],
  ])('%s', async (_name, patch, kind, corners, middle) => {
    const { continueZone, resolveZoneShape, floorHeightAt, worldToZone } = await load();
    const old = zone({ ...patch, orientationDeg: 30, breaks: [{ d: 5, z: 1 }] });
    const copy = structuredClone(old);
    const next = continueZone(old);
    expect(old).toEqual(copy);
    expect(next).toMatchObject({ role: 'audience', earHeightM: 1.6 });
    const shape = resolveZoneShape(next);
    expect(shape.orientationDeg).toBeCloseTo(30, 6);
    if (kind) expect(shape.kind).toBe(kind);
    const { toWorld } = ref(old);
    const front = toWorld(...probe(old, middle));
    expect(next.xStart).toBeCloseTo(front.x, 6);
    expect(next.yCenter).toBeCloseTo(front.y, 6);
    // An arc of 90° at the radius of the old back
    const halfFront = ref(old).isArc
      ? (ref(old).inner + 10) * (Math.PI / 4)
      : (corners[1][1] - corners[0][1]) / 2;
    corners.forEach((corner, i) => {
      const at = toWorld(...probe(old, corner));
      const found = worldToZone(next, at.x, at.y);
      expect(found.d, `corner ${i}`).toBeCloseTo(0, 6);
      expect(found.v, `corner ${i}`).toBeCloseTo(i === 0 ? -halfFront : halfFront, 6);
    });
    // The floor goes on at the height of the back, level
    for (const d of [0, shape.depthM / 2, shape.depthM]) {
      const at = ref(next).toWorld(d, 0);
      expect(floorHeightAt(next, at.x, at.y), `d = ${d}`).toBeCloseTo(3, 6);
    }
    expect(shape.depthM).toBeGreaterThan(0);
  });

  it('copies heights, breaks scaled to the depth and ear height, and nothing else', async () => {
    const { copySlope } = await load();
    const from = zone({
      earHeightM: 1.2,
      breaks: [
        { d: 4, z: 1 },
        { d: 4, z: 1.5 },
      ],
    });
    const to = zone({
      id: 'other',
      name: 'Other',
      xStart: 30,
      xEnd: 55,
      yCenter: -2,
      widthStart: 3,
      zStart: 0,
      zEnd: 0,
      shape: 'ring',
      sweepDeg: 60,
      orientationDeg: 45,
      breaks: [{ d: 3, z: 9 }],
    });
    const before = structuredClone([from, to]);
    const expected = {
      ...to,
      zStart: 1,
      zEnd: 3,
      earHeightM: 1.2,
      breaks: [
        { d: 10, z: 1 },
        { d: 10, z: 1.5 },
      ],
    };
    expect(copySlope(from, to)).toEqual(expected);
    expect([from, to]).toEqual(before);
    // To a shorter zone, and from a zone without breaks
    expect(copySlope(from, { ...to, xEnd: 35 }).breaks?.map((b) => b.d)).toEqual([2, 2]);
    expect(copySlope(zone(), to).breaks ?? []).toEqual([]);
  });
});

describe('F10 AC4: group edits turn zones', () => {
  const SHAPES: [string, Partial<Zone>][] = [
    ['trapezoid', { orientationDeg: 30 }],
    ['right-angled', { shape: 'right-trapezoid', straightSide: 'left', orientationDeg: 30 }],
    ['right-angled, unturned', { shape: 'right-trapezoid', straightSide: 'right' }],
    ['sector', { shape: 'sector', orientationDeg: -120 }],
    ['ring with a break', { shape: 'ring', orientationDeg: 180, breaks: [{ d: 4, z: 1 }] }],
  ];
  const PLACES: [number, number][] = [
    [0, 0],
    [0, -3],
    [10, 5],
    [10, -5],
    [4, 2],
  ];
  const mic = (id: string, x: number, y: number): VirtualMicInstance => ({
    id,
    name: id,
    position: { x, y, z: 1.5 },
    color: '#38bdf8',
    enabled: true,
  });
  const ZONE_REF: SceneObjectRef = { kind: 'surface', id: 'zone' };
  const refs: SceneObjectRef[] = [
    ZONE_REF,
    { kind: 'surface', id: 'two' },
    { kind: 'virtual-mic', id: 'm1' },
    { kind: 'virtual-mic', id: 'm2' },
  ];
  // A microphone on each front point: the center is (15, 4), with or without the zones
  const project = (patch: Partial<Zone>): ProjectScene => ({
    ...scene([zone(patch), zone({ ...patch, id: 'two', xStart: 20, xEnd: 30, yCenter: 5 })]),
    pointSources: [],
    virtualMics: [mic('m1', 10, 3), mic('m2', 20, 5)],
  });

  /** Every place (d, v) of `after` is where `move` takes that of `before`; `flip` swaps v. */
  async function expectMoved(
    before: Zone,
    after: AudienceSurface,
    move: (p: Xy) => Xy,
    flip = false,
  ): Promise<void> {
    const { zoneToWorld, floorHeightAt } = await load();
    for (const [d, v] of PLACES) {
      const expected = move(ref(before).toWorld(d, v));
      expectAt(zoneToWorld(after, d, flip ? -v : v), expected, 6, `(${d}, ${v})`);
    }
    const inner = move(ref(before).toWorld(6, 1));
    expect(floorHeightAt(after, inner.x, inner.y)).toBeCloseTo(ref(before).floor(6), 6);
  }

  describe.each(SHAPES)('%s', (_name, patch) => {
    it.each([30, -90, 180])('turns by %s° about the center', async (angle) => {
      const before = project(patch);
      const after = rotateObjects(before, refs, angle);
      const [cos, sin] = [Math.cos(rad(angle)), Math.sin(rad(angle))];
      const turn = ({ x, y }: Xy): Xy => ({
        x: 15 + (x - 15) * cos - (y - 4) * sin,
        y: 4 + (x - 15) * sin + (y - 4) * cos,
      });
      for (const i of [0, 1]) await expectMoved(before.surfaces[i], after.surfaces[i], turn);
    });

    it('flips about a line, and twice is unchanged', async () => {
      const before = project(patch);
      const once = flipObjects(before, refs, -1);
      const mirror = ({ x, y }: Xy): Xy => ({ x, y: -2 - y });
      for (const i of [0, 1]) {
        await expectMoved(before.surfaces[i], once.surfaces[i], mirror, true);
      }
      // Through the center, Y = 4
      const through = flipObjects(before, refs);
      await expectMoved(
        before.surfaces[0],
        through.surfaces[0],
        ({ x, y }) => ({ x, y: 8 - y }),
        true,
      );
      const twice = flipObjects(once, refs, -1);
      for (const i of [0, 1]) await expectMoved(before.surfaces[i], twice.surfaces[i], (p) => p);
    });

    it('copies to the other side as a mirror image', async () => {
      const before = project(patch);
      const { scene: after, created } = copyToOtherSide(before, [ZONE_REF]);
      expect(created).toHaveLength(1);
      expect(after.surfaces[0]).toEqual(before.surfaces[0]);
      const copy = after.surfaces.find((s) => s.id === created[0].id) as Zone;
      await expectMoved(before.surfaces[0], copy, ({ x, y }) => ({ x, y: -y }), true);
    });

    it('moves and copies without turning', async () => {
      const { floorHeightAt } = await load();
      const before = project(patch);
      const shift = ({ x, y }: Xy): Xy => ({ x: x + 2, y: y - 1 });
      const copied = duplicateObjects(before, [ZONE_REF], { x: 2, y: -1, z: 0 });
      const copy = copied.scene.surfaces.find((s) => s.id === copied.created[0].id) as Zone;
      await expectMoved(before.surfaces[0], copy, shift);
      // Breaks are heights like those of front and back: they rise with the zone
      const moved = moveObjects(before, [ZONE_REF], { x: 2, y: -1, z: 0.5 }).surfaces[0];
      for (const d of [0, 3, 4, 7, 10]) {
        const at = shift(ref(before.surfaces[0]).toWorld(d, 0));
        expect(floorHeightAt(moved, at.x, at.y)).toBeCloseTo(
          ref(before.surfaces[0]).floor(d) + 0.5,
          6,
        );
      }
    });
  });

  it('turns a zone selected alone', async () => {
    const { resolveZoneShape } = await load();
    // About which point is not said: only the direction is checked
    const after = rotateObjects(project({ orientationDeg: 30 }), [ZONE_REF], 90);
    expect(resolveZoneShape(after.surfaces[0]).orientationDeg).toBeCloseTo(120, 6);
  });
});
