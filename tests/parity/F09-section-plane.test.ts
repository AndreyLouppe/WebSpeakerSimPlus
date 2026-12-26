// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F09-section-plane.md`, written from the spec before the
 * feature exists. Never adjust them to an implementation.
 *
 * AC1 plane, D, distance from the plane, cuts · AC2 levels in the section · AC3 nothing changes
 * without the new fields · AC4 the model part: attached sections.
 *
 * Geometry. The angle is the azimuth of `transform3d.ts`: 0° = +X, +90° = +Y (stage left). The
 * direction of D is u = (cos a, sin a), its left is n = (−sin a, cos a). With the point P = (xM, yM):
 *   at 0°:          world = (D, yM), so D is X and P has D = xM
 *   at other angles: world = P + D·u, so P has D = 0, and offM = (point − P)·n
 *
 * The names of the contract are declared here and loaded at run time, so that the tests of today's
 * behaviour run before the feature exists.
 */

import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { getDemoPresetById } from '../../src/library/demo-presets.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import { removeObjects } from '../../src/model/group-edit.js';
import { ProjectStore } from '../../src/model/project-store.js';
import type {
  AudienceSurface,
  ProjectScene,
  SectionBounds2D,
  SummationMode,
  ViewportBounds2D,
} from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import {
  cutAudienceAreas,
  evaluateLevelProfile,
  shareProfileSteps,
} from '../../src/physics/level-profile.js';
import { evaluatePointLevels, evaluateSectionGrid } from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { anyScene, forRandom, splitPairs } from './random-scenes.js';
import {
  computeReferenceLevelsDb,
  createReferenceScene,
  createSpeakerMap,
  createStimulus,
  singleBand,
  type Emitter,
} from './reference-field.js';

vi.setConfig({ testTimeout: 120_000 });

// --- The contract of the spec -------------------------------------------------------------------

type Kind = 'source' | 'array' | 'mic' | 'zone';
interface Ref {
  readonly kind: Kind;
  readonly id: string;
}
interface Plane {
  readonly xM: number;
  readonly yM: number;
  readonly angleDeg: number;
  readonly dMin: number;
  readonly dMax: number;
  readonly zMin: number;
  readonly zMax: number;
  readonly attachedTo: (Ref & { readonly name: string }) | null;
}
interface Cut {
  readonly dStart: number;
  readonly dEnd: number;
  readonly zStart: number;
  readonly zEnd: number;
}
interface SectionPlaneModule {
  resolveSectionPlane(scene: ProjectScene): Plane;
  sectionToWorld(plane: Plane, d: number, z: number): Vec3;
  worldToSection(plane: Plane, point: Vec3): { d: number; z: number; offM: number };
  cutZone(plane: Plane, zone: AudienceSurface): Cut | null;
}
interface NewFields {
  readonly sliceYM?: number;
  readonly angleDeg?: number;
  readonly throughXM?: number;
  readonly attachedTo?: unknown;
}
interface SectionStore {
  setSectionPlane(
    patch: Pick<NewFields, 'sliceYM' | 'angleDeg' | 'throughXM'>,
    txKey?: string,
  ): void;
  attachSection(ref: Ref | null): void;
}

const MODULE = '../../src/model/section-plane.js';
const load = async (): Promise<SectionPlaneModule> =>
  (await import(/* @vite-ignore */ MODULE)) as SectionPlaneModule;

// --- Helpers ------------------------------------------------------------------------------------

/** Decibels, from AC2 of the spec. */
const LEVEL_DB = 0.01;
/** Decibels, for "identical" (AC3): only the rounding of 32-bit levels and of the math library. */
const SAME_DB = 0.001;

const speakers = getBuiltinSpeakerMap();

const rad = (deg: number): number => (deg * Math.PI) / 180;
const COS30 = Math.sqrt(3) / 2;

/** The place at distance `d` of a plane through (`x`, `y`) at an angle that is not 0. */
const along = (x: number, y: number, angleDeg: number, d: number, z: number): Vec3 => ({
  x: x + d * Math.cos(rad(angleDeg)),
  y: y + d * Math.sin(rad(angleDeg)),
  z,
});

function withSection(scene: ProjectScene, fields: NewFields): ProjectScene {
  return { ...scene, sectionBounds: { ...scene.sectionBounds, ...fields } as SectionBounds2D };
}

function zone(patch: Partial<AudienceSurface> = {}): AudienceSurface {
  return {
    id: 'zone',
    name: 'Zone',
    role: 'audience',
    enabled: true,
    xStart: 5,
    xEnd: 25,
    yCenter: 0,
    widthStart: 10,
    widthEnd: 10,
    zStart: 0,
    zEnd: 2,
    earHeightM: 1.6,
    ...patch,
  };
}

const PLAN: ViewportBounds2D = { xMin: -10, xMax: 30, yMin: -15, yMax: 15 };

/** No source, plan bounds as above, and section bounds that differ from them along X. */
function bare(fields: NewFields = {}, surfaces: AudienceSurface[] = []): ProjectScene {
  const scene = createReferenceScene({
    emitters: [],
    band: singleBand(100),
    plan: PLAN,
    section: { xMin: -2, xMax: 20, zMin: 0.5, zMax: 9, sliceYM: 0 },
  });
  return withSection({ ...scene, surfaces }, fields);
}

function expectPoint(actual: Vec3, expected: Vec3): void {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.z).toBeCloseTo(expected.z, 6);
}

function expectCut(actual: Cut | null, [dStart, dEnd, zStart, zEnd]: number[]): void {
  expect(actual).not.toBeNull();
  const cut = actual as Cut;
  expect(cut.dStart).toBeCloseTo(dStart, 6);
  expect(cut.dEnd).toBeCloseTo(dEnd, 6);
  expect(cut.zStart).toBeCloseTo(zStart, 6);
  expect(cut.zEnd).toBeCloseTo(zEnd, 6);
}

/** Today's layout of one axis of a map, written again here. */
function axis(min: number, max: number, stepM: number): number[] {
  const count = Math.max(2, Math.floor((max - min) / stepM) + 1);
  return Array.from({ length: count }, (_, i) => min + (i / (count - 1)) * (max - min));
}

function expectLevels(actual: ArrayLike<number>, expected: ArrayLike<number>, limit: number): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    // Written so that a level that is not a number fails
    if (!(Math.abs(actual[i] - expected[i]) <= limit)) {
      expect.fail(`level ${i} of ${expected.length}: ${actual[i]} dB, expected ${expected[i]} dB`);
    }
  }
}

/**
 * The cut of a zone, by clipping the line P + D·u against the four sides of the trapezoid: each side
 * is a linear condition a + b·D ≤ 0. Floor heights. Independent of the code under test.
 */
function clipZone(x: number, y: number, angleDeg: number, area: AudienceSurface): Cut | null {
  const ux = angleDeg === 0 ? 1 : Math.cos(rad(angleDeg));
  const uy = angleDeg === 0 ? 0 : Math.sin(rad(angleDeg));
  // X of the world at D = 0
  const x0 = angleDeg === 0 ? 0 : x;
  const length = area.xEnd - area.xStart;
  const share = (d: number): number => (x0 + d * ux - area.xStart) / length;
  const half = (u: number): number => (area.widthStart + (area.widthEnd - area.widthStart) * u) / 2;
  const height = (u: number): number => area.zStart + (area.zEnd - area.zStart) * u;
  const sides = [
    (d: number): number => -share(d),
    (d: number): number => share(d) - 1,
    (d: number): number => y + d * uy - area.yCenter - half(share(d)),
    (d: number): number => area.yCenter - (y + d * uy) - half(share(d)),
  ];
  let from = -1e6;
  let to = 1e6;
  for (const side of sides) {
    const a = side(0);
    const b = side(1) - a;
    // Rounding must not move a line off the side it runs along
    if (Math.abs(b) < 1e-12) {
      if (a > 1e-9) return null;
    } else if (b > 0) to = Math.min(to, (1e-9 - a) / b);
    else from = Math.max(from, (1e-9 - a) / b);
  }
  if (to - from < 0.1 - 1e-7) return null;
  return { dStart: from, dEnd: to, zStart: height(share(from)), zEnd: height(share(to)) };
}

// --- AC1 ----------------------------------------------------------------------------------------

describe('F09 AC1: the plane', () => {
  it('is today’s plane without the new fields', async () => {
    const { resolveSectionPlane } = await load();
    const plane = resolveSectionPlane(bare({ sliceYM: 3.5 }));
    expect(plane).toMatchObject({ xM: 0, yM: 3.5, angleDeg: 0, attachedTo: null });
    // At 0° the range is that of the section bounds, not that of the plan
    expect(plane).toMatchObject({ dMin: -2, dMax: 20, zMin: 0.5, zMax: 9 });
  });

  // Point (10, 5) in a plan of X −10…30 and Y −15…15. D is limited by the first edge met:
  //   90°: y = 5 + D            → D = −20…10
  //  −90°: y = 5 − D            → D = −10…20
  //  180°: x = 10 − D           → D = −20…20
  //  −30°: x = 10 + D·cos30 gives |D| ≤ 20/cos30 = 23.094; y = 5 − D/2 gives D = −20…40
  //   45°: x = 10 + D/√2 gives D = −20√2…20√2; y = 5 + D/√2 gives D = −20√2…10√2
  it.each([
    [90, -20, 10],
    [-90, -10, 20],
    [180, -20, 20],
    [-30, -20, 20 / COS30],
    [45, -20 * Math.SQRT2, 10 * Math.SQRT2],
  ])('at %s° runs from one edge of the plan to the other', async (angleDeg, dMin, dMax) => {
    const { resolveSectionPlane } = await load();
    const plane = resolveSectionPlane(bare({ sliceYM: 5, throughXM: 10, angleDeg }));
    expect(plane).toMatchObject({ xM: 10, yM: 5, angleDeg, attachedTo: null });
    expect(plane.dMin).toBeCloseTo(dMin, 6);
    expect(plane.dMax).toBeCloseTo(dMax, 6);
    expect(plane).toMatchObject({ zMin: 0.5, zMax: 9 });
  });

  it.each([
    [540, 180],
    [-180, 180],
    [180, 180],
    [270, -90],
    [-270, 90],
    [360, 0],
    [-390, -30],
  ])('wraps %s° to %s°', async (stored, expected) => {
    const { resolveSectionPlane } = await load();
    expect(resolveSectionPlane(bare({ angleDeg: stored })).angleDeg).toBeCloseTo(expected, 9);
  });

  it('counts damaged values as absent', async () => {
    const { resolveSectionPlane } = await load();
    for (const bad of [NaN, Infinity, -Infinity, '30', null]) {
      const fields = { angleDeg: bad, throughXM: bad } as unknown as NewFields;
      const plane = resolveSectionPlane(bare({ ...fields, sliceYM: 2 }));
      expect(plane, String(bad)).toMatchObject({ xM: 0, yM: 2, angleDeg: 0, dMin: -2, dMax: 20 });
    }
  });

  // D = 7 or 4 or 10 along u from P = (10, 5), and 3 or 2 m to the left along n
  it.each([
    // 0°: D is X; left is +Y
    [0, 7, 0.5, { x: 7, y: 5.5 }],
    // 90°: u = +Y, left = −X
    [90, 4, 3, { x: 7, y: 9 }],
    [90, -4, -3, { x: 13, y: 1 }],
    // 180°: u = −X, left = −Y
    [180, 4, 2, { x: 6, y: 3 }],
    // −30°: u = (cos30, −1/2), n = (1/2, cos30)
    [-30, 10, 2, { x: 10 + 10 * COS30 + 1, y: 5 - 5 + 2 * COS30 }],
  ])('at %s° converts D = %s, %s m off, and back', async (angleDeg, d, offM, at) => {
    const { resolveSectionPlane, sectionToWorld, worldToSection } = await load();
    const plane = resolveSectionPlane(bare({ sliceYM: 5, throughXM: 10, angleDeg }));
    const found = worldToSection(plane, { ...at, z: 2.5 });
    expect(found.d).toBeCloseTo(d, 6);
    expect(found.z).toBeCloseTo(2.5, 9);
    expect(found.offM).toBeCloseTo(offM, 6);
    // The place in the plane beside the point
    const nx = -Math.sin(rad(angleDeg));
    const ny = Math.cos(rad(angleDeg));
    expectPoint(sectionToWorld(plane, d, 2.5), {
      x: at.x - offM * nx,
      y: at.y - offM * ny,
      z: 2.5,
    });
  });
});

describe('F09 AC1: cuts of audience zones', () => {
  const planeOf = async (fields: NewFields): Promise<[SectionPlaneModule, Plane]> => {
    const module = await load();
    return [module, module.resolveSectionPlane(bare(fields))];
  };

  // Zone: X 5…25, Y −5…5, floor rising from 0 at X = 5 to 2 at X = 25, so floor = (X − 5)/10.
  // [dStart, dEnd, floor at dStart, floor at dEnd]
  it.each([
    ['0°: D is X', { sliceYM: 2 }, [5, 25, 0, 2]],
    ['along the side edge', { sliceYM: 5 }, [5, 25, 0, 2]],
    // y = 2 + D, at X = 15 where the floor is 1 everywhere
    ['90°: across, level', { throughXM: 15, sliceYM: 2, angleDeg: 90 }, [-7, 3, 1, 1]],
    // y = 2 − D
    ['−90°: across', { throughXM: 15, sliceYM: 2, angleDeg: -90 }, [-3, 7, 1, 1]],
    // x = 10 − D: D = −15 at X = 25 (floor 2), D = 5 at X = 5 (floor 0)
    ['180°: from the back', { throughXM: 10, sliceYM: 2, angleDeg: 180 }, [-15, 5, 2, 0]],
    // x = 10 + D·cos30, y = −D/2. Front edge: D = −5/cos30. Side y = −5: D = 10, X = 10 + 10·cos30
    [
      '−30°: in at the front, out at the side',
      { throughXM: 10, angleDeg: -30 },
      [-5 / COS30, 10, 0, (5 + 10 * COS30) / 10],
    ],
  ])('%s', async (_name, fields, expected) => {
    const [{ cutZone }, plane] = await planeOf(fields);
    expectCut(cutZone(plane, zone()), expected);
    // The independent calculation used further down gives the same known answers
    expectCut(clipZone(plane.xM, plane.yM, plane.angleDeg, zone()), expected);
  });

  // Rectangle X 0…10, Y −4…4. The plane at −45° through (X, 4) runs inside from there to X = 10:
  // length (10 − X)·√2
  it('cuts a corner, and leaves out one shorter than 0.1 m', async () => {
    const square = zone({ xStart: 0, xEnd: 10, widthStart: 8, widthEnd: 8, zStart: 1, zEnd: 1 });
    for (const [x, length] of [
      [9, Math.SQRT2],
      [9.9, 0.1 * Math.SQRT2],
    ]) {
      const [{ cutZone }, plane] = await planeOf({ throughXM: x, sliceYM: 4, angleDeg: -45 });
      expectCut(cutZone(plane, square), [0, length, 1, 1]);
    }
    const [{ cutZone }, plane] = await planeOf({ throughXM: 9.95, sliceYM: 4, angleDeg: -45 });
    expect(cutZone(plane, square)).toBeNull(); // 0.071 m
  });

  // Entered from the back: at X = 25 the width is 6 and the floor 2, at X = 5 they are 12 and 0.
  // At y = 4 the half width 3 + (25 − X)·3/20 reaches 4 at X = 55/3, where the floor is 4/3.
  const backwards = zone({
    xStart: 25,
    xEnd: 5,
    widthStart: 6,
    widthEnd: 12,
    zStart: 2,
    zEnd: 0,
  });

  it('cuts a zone that was entered backwards, at its changing width', async () => {
    const [{ cutZone }, front] = await planeOf({ sliceYM: 4 });
    expectCut(cutZone(front, backwards), [5, 55 / 3, 0, 4 / 3]);
    // At 180° through X = 0, D = −X
    const [, turned] = await planeOf({ sliceYM: 4, angleDeg: 180 });
    expectCut(cutZone(turned, backwards), [-55 / 3, -5, 4 / 3, 0]);
  });

  it('finds no cut where the plane misses the zone', async () => {
    for (const fields of [
      { sliceYM: 5.2 },
      { throughXM: 26, angleDeg: 90 },
      { throughXM: 4, angleDeg: -90 },
      // Far beside: y = 12 + D·0.5 only comes down to 5 in front of the zone
      { sliceYM: 12, throughXM: 10, angleDeg: 30 },
    ]) {
      const [{ cutZone }, plane] = await planeOf(fields);
      expect(cutZone(plane, zone()), JSON.stringify(fields)).toBeNull();
    }
  });

  it('finds no cut in a zone of zero size', async () => {
    const [{ cutZone }, across] = await planeOf({ throughXM: 15, angleDeg: 90 });
    expect(cutZone(across, zone({ widthStart: 0, widthEnd: 0 }))).toBeNull();
    const [, front] = await planeOf({});
    expect(cutZone(front, zone({ xEnd: 5 }))).toBeNull();
  });

  it('agrees with the clipped line on random zones and planes', async () => {
    const { resolveSectionPlane, cutZone } = await load();
    const tenths = (min: number, max: number): fc.Arbitrary<number> =>
      fc.integer({ min: min * 10, max: max * 10 }).map((n) => n / 10);
    const random = fc.record({
      area: fc.record({
        xStart: tenths(0, 20),
        length: tenths(1, 10).chain((l) => fc.constantFrom(l, -l)),
        yCenter: tenths(-5, 5),
        widthStart: tenths(1, 12),
        widthEnd: tenths(1, 12),
        zStart: tenths(0, 3),
        zEnd: tenths(0, 3),
      }),
      x: tenths(-5, 25),
      y: tenths(-10, 10),
      angleDeg: fc.integer({ min: -179, max: 180 }),
    });
    await forRandom(random, ({ area: { length, ...rest }, x, y, angleDeg }) => {
      const area = zone({ ...rest, xEnd: rest.xStart + length });
      const plane = resolveSectionPlane(bare({ throughXM: x, sliceYM: y, angleDeg }));
      const expected = clipZone(x, y, angleDeg, area);
      // At the limit of 0.1 m, rounding decides
      if (expected && expected.dEnd - expected.dStart < 0.101) return;
      const actual = cutZone(plane, area);
      if (!expected) {
        expect(actual === null || actual.dEnd - actual.dStart < 0.101).toBe(true);
        return;
      }
      expectCut(actual, [expected.dStart, expected.dEnd, expected.zStart, expected.zEnd]);
    });
  });

  // Through (10, 0) at −30°. Main zone: as above, D = −5/cos30…10. Balcony: X 12…16, Y −10…10,
  // floor 3: D = 2/cos30…6/cos30. Both at ear height 1.6 above the floor.
  const areas = [
    zone({ id: 'main' }),
    zone({ id: 'stage', role: 'stage' }),
    zone({ id: 'off', enabled: false }),
    zone({ id: 'far', yCenter: 14, widthStart: 2, widthEnd: 2 }),
    zone({ id: 'balcony', xStart: 12, xEnd: 16, widthStart: 20, widthEnd: 20, zStart: 3, zEnd: 3 }),
  ];
  const angled = { throughXM: 10, angleDeg: -30 };

  it('lists the cut audience areas along the plane, at ear height', () => {
    const cuts = cutAudienceAreas(bare(angled, areas));
    expect(cuts.map(({ surfaceId }) => surfaceId)).toEqual(['main', 'balcony']);
    const [main, balcony] = cuts;
    expect(main.xStart).toBeCloseTo(-5 / COS30, 6);
    expect(main.xEnd).toBeCloseTo(10, 6);
    expect(main.zStart).toBeCloseTo(1.6, 6);
    expect(main.zEnd).toBeCloseTo((5 + 10 * COS30) / 10 + 1.6, 6);
    expect(balcony.xStart).toBeCloseTo(2 / COS30, 6);
    expect(balcony.xEnd).toBeCloseTo(6 / COS30, 6);
    expect(balcony.zStart).toBeCloseTo(4.6, 6);
    expect(balcony.zEnd).toBeCloseTo(4.6, 6);
  });

  it('gives an empty list and profile for a plane that misses everything', () => {
    // At 0° this plane would cut the main zone; across at X = 40 it passes behind everything
    const scene = bare({ throughXM: 40, angleDeg: 90 }, areas.slice(0, 3));
    expect(cutAudienceAreas(scene)).toEqual([]);
    expect(evaluateLevelProfile(scene, createSpeakerMap(), 20).areas).toEqual([]);
  });
});

// --- AC2 ----------------------------------------------------------------------------------------

/** A mirrored pair, a sub array and ground: none of it symmetric about the planes used here. */
function pa(mode: SummationMode): ProjectScene {
  const preset = getDemoPresetById('club-cardioid-pa').createScene();
  return {
    ...preset,
    bandSelection: { kind: 'single', frequencyHz: 125, bandwidthOctaves: 1 },
    summation: { mode, transitionHz: 125 },
    planBounds: { xMin: -2, xMax: 10, yMin: -6, yMax: 6 },
    sectionBounds: { xMin: -2, xMax: 10, zMin: 0, zMax: 4, sliceYM: 1 },
  };
}

// Through (2, 1) at −30°: x = 2 + D·cos30 ∈ [−2, 10] and y = 1 − D/2 ∈ [−6, 6]
// give D ∈ [−4/cos30, 8/cos30] and [−10, 14]
const ANGLED = { sliceYM: 1, throughXM: 2, angleDeg: -30 };
const D_MIN = -4 / COS30;
const D_MAX = 8 / COS30;

interface Grid {
  readonly ds: number[];
  readonly zs: number[];
  readonly splDb: Float32Array;
}

/** The section grid, checked for its bounds and size; `ds` are the distances of its columns. */
function section(
  scene: ProjectScene,
  map: ReturnType<typeof getBuiltinSpeakerMap>,
  [dMin, dMax]: number[],
  stepM: number = 2,
): Grid {
  const grid = evaluateSectionGrid(scene, map, stepM);
  expect(grid.bounds.xMin).toBeCloseTo(dMin, 6);
  expect(grid.bounds.xMax).toBeCloseTo(dMax, 6);
  const ds = axis(dMin, dMax, stepM);
  const zs = axis(scene.sectionBounds.zMin, scene.sectionBounds.zMax, stepM);
  expect([grid.cols, grid.rows]).toEqual([ds.length, zs.length]);
  return { ds, zs, splDb: grid.splDb };
}

const placesOf = ({ ds, zs }: Grid, x: number, y: number, angleDeg: number): Vec3[] =>
  zs.flatMap((z) => ds.map((d) => along(x, y, angleDeg, d, z)));

/** The project turned by `deg` about the vertical axis at the origin. No mirrored pair allowed. */
function turn(scene: ProjectScene, deg: number): ProjectScene {
  const place = ({ x, y, z }: Vec3): Vec3 => ({
    x: x * Math.cos(rad(deg)) - y * Math.sin(rad(deg)),
    y: x * Math.sin(rad(deg)) + y * Math.cos(rad(deg)),
    z,
  });
  return {
    ...scene,
    pointSources: scene.pointSources.map((source) => ({
      ...source,
      position: place(source.position),
      orientation: {
        ...source.orientation,
        azimuthDeg: source.orientation.azimuthDeg + deg,
      },
    })),
    subArrays: scene.subArrays.map((array) => ({
      ...array,
      origin: place(array.origin),
      azimuthDeg: array.azimuthDeg + deg,
    })),
  };
}

const MODES: SummationMode[] = ['coherent', 'hybrid', 'power'];

describe('F09 AC2: levels in an angled section', () => {
  it('the reference gives −6.02 dB per doubling and +6.02 dB for two sources in phase', () => {
    const at = (emitters: Emitter[], x: number): number =>
      computeReferenceLevelsDb(emitters, [{ x, y: 0, z: 0 }], createStimulus([100], [1]))[0];
    const one: Emitter = { id: 'a', position: { x: 0, y: 0, z: 0 } };
    // The air takes less than 0.01 dB at 100 Hz over these few metres
    expect(at([one], 2) - at([one], 4)).toBeCloseTo(6.02, 1);
    expect(at([one, { ...one, id: 'b' }], 2) - at([one], 2)).toBeCloseTo(6.0206, 3);
  });

  it('are those of the closed form at every cell', () => {
    const emitters: Emitter[] = [
      { id: 'a', position: { x: 0, y: 3, z: 3 } },
      { id: 'b', position: { x: 1, y: -2, z: 1 }, delayMs: 3, gainDb: -4 },
    ];
    const scene = withSection(
      createReferenceScene({
        emitters,
        band: singleBand(63),
        plan: { xMin: -2, xMax: 10, yMin: -6, yMax: 6 },
        section: { xMin: -2, xMax: 10, zMin: 0, zMax: 4, sliceYM: 1 },
      }),
      ANGLED,
    );
    const grid = section(scene, createSpeakerMap(), [D_MIN, D_MAX]);
    const expected = computeReferenceLevelsDb(
      emitters,
      placesOf(grid, 2, 1, -30),
      createStimulus([63], [1]),
    );
    expectLevels(grid.splDb, expected, LEVEL_DB);
  });

  it.each(MODES)('are those of single points at the same places (%s)', (mode) => {
    const scene = withSection(pa(mode), ANGLED);
    const grid = section(scene, speakers, [D_MIN, D_MAX]);
    const expected = evaluatePointLevels(scene, speakers, placesOf(grid, 2, 1, -30));
    expectLevels(grid.splDb, expected, LEVEL_DB);
  });

  it.each(MODES)('stay when the scene and the plane turn by 90° (%s)', (mode) => {
    const scene = withSection(splitPairs(pa(mode)), ANGLED);
    // (x, y) → (−y, x): the point (2, 1) goes to (−1, 2), the plan bounds turn with the scene
    const turned = withSection(
      { ...turn(scene, 90), planBounds: { xMin: -6, xMax: 6, yMin: -2, yMax: 10 } },
      { sliceYM: 2, throughXM: -1, angleDeg: 60 },
    );
    const before = section(scene, speakers, [D_MIN, D_MAX]);
    const after = section(turned, speakers, [D_MIN, D_MAX]);
    expectLevels(after.splDb, before.splDb, LEVEL_DB);
  });

  it.each(MODES)('stay when the scene and the plane turn by 37° (%s)', async (mode) => {
    const { resolveSectionPlane } = await load();
    const scene = splitPairs(pa(mode));
    const x = 2 * Math.cos(rad(37)) - Math.sin(rad(37));
    const y = 2 * Math.sin(rad(37)) + Math.cos(rad(37));
    const turned = withSection(turn(scene, 37), { sliceYM: y, throughXM: x, angleDeg: 7 });
    // The plan does not turn, so the range of D differs: compare at the distances of the turned one
    const plane = resolveSectionPlane(turned);
    const after = section(turned, speakers, [plane.dMin, plane.dMax]);
    const expected = evaluatePointLevels(scene, speakers, placesOf(after, 2, 1, -30));
    expectLevels(after.splDb, expected, LEVEL_DB);
  });

  it('names the plane in the grid', () => {
    const grid = evaluateSectionGrid(withSection(pa('coherent'), ANGLED), speakers, 4);
    const { plane } = grid as unknown as { plane: Plane };
    expect(plane).toMatchObject({ xM: 2, yM: 1, angleDeg: -30, attachedTo: null });
  });

  it('are those of single points along each cut of the profile', () => {
    // Floor: X 1.5…18.5, Y −6…6, level. Through (2, 1) at −30°: in at X = 1.5, D = −0.5/cos30,
    // out at Y = −6, D = 14. Ear height 1.65 above a floor made to rise from 0 to 1.7 m
    const scene = withSection(pa('hybrid'), ANGLED);
    const raked = {
      ...scene,
      surfaces: scene.surfaces.map((area) =>
        area.id === 'surf-floor' ? { ...area, zEnd: 1.7 } : area,
      ),
    };
    const [floor, ...others] = evaluateLevelProfile(raked, speakers, 20).areas;
    expect(others).toEqual([]);
    const from = -0.5 / COS30;
    const places = Array.from({ length: 21 }, (_, i) => {
      const d = from + (i / 20) * (14 - from);
      const x = 2 + d * COS30;
      // floor = (X − 1.5)·1.7/17
      return along(2, 1, -30, d, (x - 1.5) / 10 + 1.65);
    });
    expect(floor.xM.length).toBe(21);
    places.forEach((_, i) => {
      expect(floor.xM[i]).toBeCloseTo(from + (i / 20) * (14 - from), 4);
    });
    expectLevels(floor.allDb, evaluatePointLevels(raked, speakers, places), LEVEL_DB);
  });
});

// --- AC3 ----------------------------------------------------------------------------------------

/** Today's cuts, written again from the sides of the zone at the height of the plane. */
function cutsToday(scene: ProjectScene): number[][] {
  const { sliceYM } = scene.sectionBounds;
  return scene.surfaces.flatMap((area) => {
    if (!area.enabled || area.role !== 'audience') return [];
    const cut = clipZone(0, sliceYM, 0, area);
    return cut
      ? [[cut.dStart, cut.dEnd, cut.zStart + area.earHeightM, cut.zEnd + area.earHeightM]]
      : [];
  });
}

/** Levels at Y = `sliceYM`, D = X: grid, cuts and profile of `scene` against today's rule. */
function expectAsToday(scene: ProjectScene): void {
  const { xMin, xMax, zMin, zMax, sliceYM } = scene.sectionBounds;
  const STEP = 8;
  const grid = evaluateSectionGrid(scene, speakers, STEP);
  expect(grid.bounds).toMatchObject({ xMin, xMax, zMin, zMax, sliceYM });
  const xs = axis(xMin, xMax, STEP);
  const zs = axis(zMin, zMax, STEP);
  expect([grid.cols, grid.rows]).toEqual([xs.length, zs.length]);
  const cells = zs.flatMap((z) => xs.map((x) => ({ x, y: sliceYM, z })));
  expectLevels(grid.splDb, evaluatePointLevels(scene, speakers, cells), SAME_DB);

  const expected = cutsToday(scene);
  const cuts = cutAudienceAreas(scene);
  expect(cuts.length).toBe(expected.length);
  cuts.forEach(({ xStart, xEnd, zStart, zEnd }, i) => {
    [xStart, xEnd, zStart, zEnd].forEach((value, k) => {
      expect(value).toBeCloseTo(expected[i][k], 6);
    });
  });

  const steps = shareProfileSteps(cuts, 12);
  const { areas } = evaluateLevelProfile(scene, speakers, 12);
  expect(areas.length).toBe(cuts.length);
  areas.forEach((area, i) => {
    const [from, to, low, high] = expected[i];
    const places = Array.from({ length: steps[i] + 1 }, (_, j) => {
      const t = j / steps[i];
      return { x: from * (1 - t) + to * t, y: sliceYM, z: low * (1 - t) + high * t };
    });
    expect(area.xM.length).toBe(places.length);
    places.forEach(({ x }, j) => {
      expect(area.xM[j]).toBeCloseTo(x, 4);
    });
    expectLevels(area.allDb, evaluatePointLevels(scene, speakers, places), SAME_DB);
  });
}

// The live club preset on the code before F09 (commit 9d70017): section grid at 2.5 m, some of its
// cells, and the 9 levels of the profile of the floor in 8 steps
const TODAY_SIZE = [11, 3];
const TODAY_CELLS = [
  [0, 104.6161],
  [4, 113.815],
  [13, 106.828],
  [17, 108.604],
  [26, 106.4134],
  [31, 104.9581],
];
const TODAY_PROFILE = [
  109.7447, 109.8188, 111.6382, 111.1057, 110.8372, 108.0591, 108.3047, 105.5382, 106.3408,
];

describe('F09 AC3: nothing changes without the new fields', () => {
  it('grid, bounds, cuts and profile of random projects follow today’s rule', async () => {
    await forRandom(anyScene, expectAsToday);
  });

  it('an angle of 0 written out is the same as none', async () => {
    await forRandom(anyScene, (scene) => {
      const written = withSection(scene, { angleDeg: 0, throughXM: 0 });
      const grid = evaluateSectionGrid(written, speakers, 8);
      expect(grid.splDb).toEqual(evaluateSectionGrid(scene, speakers, 8).splDb);
      expect(cutAudienceAreas(written)).toEqual(cutAudienceAreas(scene));
      expect(evaluateLevelProfile(written, speakers, 12).areas).toEqual(
        evaluateLevelProfile(scene, speakers, 12).areas,
      );
    });
  });

  // Figures of the live club preset, taken on the code before this feature
  it('the live club preset keeps its section and its profile', () => {
    const scene: ProjectScene = {
      ...getDemoPresetById('club-cardioid-pa').createScene(),
      broadbandPrecision: 1,
    };
    const grid = evaluateSectionGrid(scene, speakers, 2.5);
    expect(grid.bounds).toMatchObject({ xMin: -5, xMax: 20, zMin: 0, zMax: 6, sliceYM: 0 });
    expect([grid.cols, grid.rows]).toEqual(TODAY_SIZE);
    expectLevels(
      TODAY_CELLS.map(([cell]) => grid.splDb[cell]),
      TODAY_CELLS.map(([, level]) => level),
      SAME_DB,
    );
    const cuts = cutAudienceAreas(scene);
    expect(cuts).toHaveLength(1);
    expect(cuts[0].surfaceId).toBe('surf-floor');
    expect(cuts[0].xStart).toBeCloseTo(1.5, 6);
    expect(cuts[0].xEnd).toBeCloseTo(18.5, 6);
    const [area] = evaluateLevelProfile(scene, speakers, 8).areas;
    expectLevels(area.allDb, TODAY_PROFILE, SAME_DB);
  });

  it('the saved file holds no new field', () => {
    const store = new ProjectStore();
    store.replaceProject(getDemoPresetById('club-cardioid-pa').createScene());
    store.setSliceYM(2);
    store.removePointSource('ps-fill-l');
    const text = serializeProjectBundle(store.scene, DEFAULT_COLORMAP_CONFIG, []);
    const saved = JSON.parse(text) as { scene: { sectionBounds: unknown } };
    expect(saved.scene.sectionBounds).toStrictEqual({
      xMin: -5,
      xMax: 20,
      zMin: 0,
      zMax: 6,
      sliceYM: 2,
    });
  });

  it('a saved file keeps the new fields', () => {
    const fields = {
      sliceYM: 1,
      throughXM: 2,
      angleDeg: -30,
      attachedTo: { kind: 'mic', id: 'mic-foh' },
    };
    const scene = withSection(getDemoPresetById('club-cardioid-pa').createScene(), fields);
    const text = serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, []);
    expect(deserializeProjectBundle(text).scene.sectionBounds).toMatchObject(fields);
  });
});

// --- AC4, the model -----------------------------------------------------------------------------

describe('F09 AC4: an attached section', () => {
  // Main L (0.4, 4.5) at −12°, the sub array (0.5, 0) at 0°, FOH microphone (13.5, 0),
  // floor zone: X 1.5…18.5, so its middle is (10, 0)
  const open = (): [ProjectStore, SectionStore] => {
    const store = new ProjectStore();
    store.replaceProject(getDemoPresetById('club-cardioid-pa').createScene());
    return [store, store as unknown as SectionStore];
  };
  const MAIN: Ref = { kind: 'source', id: 'ps-main-l' };
  const AT_MAIN = { xM: 0.4, yM: 4.5, angleDeg: -12 };
  const planeOf = async (store: ProjectStore): Promise<Plane> =>
    (await load()).resolveSectionPlane(store.scene);

  it.each([
    [MAIN, 'Main L', 0.4, 4.5, -12],
    [{ kind: 'array', id: 'sa-center-cardioid' } as const, 'Center Cardioid Subs', 0.5, 0, 0],
    [{ kind: 'mic', id: 'mic-foh' } as const, 'FOH Mix Position', 13.5, 0, 0],
    [{ kind: 'zone', id: 'surf-floor' } as const, 'Main Standing Floor', 10, 0, 0],
  ])('goes through %o', async (ref: Ref, name, xM, yM, angleDeg) => {
    const [store, actions] = open();
    actions.attachSection(ref);
    const plane = await planeOf(store);
    expect(plane.attachedTo).toEqual({ ...ref, name });
    expect(plane.xM).toBeCloseTo(xM, 9);
    expect(plane.yM).toBeCloseTo(yM, 9);
    expect(plane.angleDeg).toBeCloseTo(angleDeg, 9);
  });

  it('wraps the azimuth of its object', async () => {
    const [store, actions] = open();
    actions.attachSection(MAIN);
    store.updatePointSource('ps-main-l', {
      orientation: { azimuthDeg: -180, tiltDeg: 0, rollDeg: 0 },
    });
    expect((await planeOf(store)).angleDeg).toBeCloseTo(180, 9);
  });

  it('follows its object when it is moved and turned, without rewriting the stored point', async () => {
    const [store, actions] = open();
    actions.attachSection(MAIN);
    const stored = store.scene.sectionBounds;
    store.updatePointSource('ps-main-l', {
      position: { x: 2, y: -3, z: 4 },
      orientation: { azimuthDeg: 40, tiltDeg: -5, rollDeg: 0 },
    });
    expect(await planeOf(store)).toMatchObject({ xM: 2, yM: -3, angleDeg: 40 });
    expect(store.scene.sectionBounds).toEqual(stored);
  });

  it('is attached in one undo step', async () => {
    const [store, actions] = open();
    const before = store.scene;
    actions.attachSection(MAIN);
    expect(store.undo()).toBe(true);
    expect(store.scene).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect((await planeOf(store)).attachedTo).toBeNull();
  });

  it('becomes free at its place when asked', async () => {
    const [store, actions] = open();
    actions.attachSection(MAIN);
    actions.attachSection(null);
    store.updatePointSource('ps-main-l', { position: { x: 3, y: 3, z: 3 } });
    expect(await planeOf(store)).toMatchObject({ ...AT_MAIN, attachedTo: null });
  });

  it('becomes free when it is turned, around the same point', async () => {
    const [store, actions] = open();
    actions.attachSection(MAIN);
    actions.setSectionPlane({ angleDeg: 30 });
    expect(await planeOf(store)).toMatchObject({ xM: 0.4, yM: 4.5, angleDeg: 30 });
    expect((await planeOf(store)).attachedTo).toBeNull();
  });

  it('makes a drag one undo step', async () => {
    const [store, actions] = open();
    const before = store.scene;
    actions.setSectionPlane({ angleDeg: 10 }, 'turn');
    actions.setSectionPlane({ angleDeg: 25, throughXM: 4, sliceYM: 1 }, 'turn');
    expect(await planeOf(store)).toMatchObject({ xM: 4, yM: 1, angleDeg: 25 });
    store.undo();
    expect(store.scene).toEqual(before);
    expect(store.canUndo).toBe(false);
  });

  const removals: [Ref, (store: ProjectStore) => void][] = [
    [MAIN, (store) => store.removePointSource('ps-main-l')],
    [{ kind: 'array', id: 'sa-center-cardioid' }, (s) => s.removeSubArray('sa-center-cardioid')],
    [{ kind: 'mic', id: 'mic-foh' }, (store) => store.removeVirtualMic('mic-foh')],
    [{ kind: 'zone', id: 'surf-floor' }, (store) => store.removeSurface('surf-floor')],
    [
      MAIN,
      (store) => {
        store.setSelectedObjects([{ kind: 'point-source', id: 'ps-main-l' }]);
        store.editSelection(removeObjects);
      },
    ],
  ];

  it.each(removals)('stays at its last place when %o is deleted', async (ref, remove) => {
    const [store, actions] = open();
    actions.attachSection(ref);
    // Moved first: the place at the time of deletion holds, not that at the time of attaching
    store.updatePointSource('ps-main-l', { position: { x: 2, y: -3, z: 4 } });
    store.updateSubArray('sa-center-cardioid', { origin: { x: 1, y: 2, z: 0 }, azimuthDeg: 20 });
    store.updateVirtualMic('mic-foh', { position: { x: 9, y: 2, z: 1 } });
    store.updateSurface('surf-floor', { yCenter: 1 });
    const last = await planeOf(store);
    const before = store.scene;
    remove(store);
    const after = await planeOf(store);
    expect(after).toMatchObject({ xM: last.xM, yM: last.yM, angleDeg: last.angleDeg });
    expect(after.attachedTo).toBeNull();
    // One step brings back the object and the attachment
    store.undo();
    expect(store.scene).toEqual(before);
    expect(await planeOf(store)).toEqual(last);
  });

  it('is not passed on to a copy', async () => {
    const [store, actions] = open();
    actions.attachSection(MAIN);
    store.setSelectedObjects([{ kind: 'point-source', id: 'ps-main-l' }]);
    store.copySelection();
    expect(store.pasteCopies()).toBe(true);
    const copy = store.scene.pointSources[store.scene.pointSources.length - 1];
    expect(copy.id).not.toBe('ps-main-l');
    store.updatePointSource(copy.id, { position: { x: 8, y: 8, z: 3 } });
    const plane = await planeOf(store);
    expect(plane).toMatchObject(AT_MAIN);
    expect(plane.attachedTo?.id).toBe('ps-main-l');
  });

  it.each([
    ['a missing object', { kind: 'source', id: 'gone' }],
    ['an object of another kind', { kind: 'mic', id: 'ps-main-l' }],
    ['an unknown kind', { kind: 'speaker', id: 'ps-main-l' }],
    ['no id', { kind: 'source' }],
    ['a number', 7],
    ['nothing', null],
  ])('keeps the stored point and angle with a reference to %s', async (_name, attachedTo) => {
    const { resolveSectionPlane } = await load();
    const scene = withSection(getDemoPresetById('club-cardioid-pa').createScene(), {
      sliceYM: 2,
      throughXM: 3,
      angleDeg: 45,
      attachedTo,
    });
    expect(resolveSectionPlane(scene)).toMatchObject({
      xM: 3,
      yM: 2,
      angleDeg: 45,
      attachedTo: null,
    });
  });
});
