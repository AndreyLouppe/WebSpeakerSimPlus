// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F15-auto-splay.md`, written from the spec before the
 * feature exists. Never adjust them to an implementation.
 *
 * AC1 places and figures · AC2 against all combinations · AC3 random arrays and floors · AC4 against
 * `Curved` · AC5 regions.
 *
 * Rules of the spec that the tests lean on: places at whole multiples of 0.5 m from the reference point;
 * standard deviations of the whole set (divisor n); the deepest place of all bands; `gap` from 0;
 * `fromM` and `toM` in the order of the boxes; with `high` the direction to the place that the reference
 * point sees highest, the tilt, unless kept, from min(high, 0) − 10° to high + 2°, both ends clamped
 * into −45° to 15°; in a spiral k counts from 0 and b is
 * not negative. The spec does not say how halves round: both ways are accepted.
 */

import * as fc from 'fast-check';
import { DEFAULT_ATMOSPHERE, computeAirAbsorptionDbPerMeter } from 'stagebus/acoustics';
import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import { describe, expect, it, vi } from 'vitest';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type {
  AudienceSurface,
  LineArrayInstance,
  ProjectScene,
} from '../../src/model/project-types.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import {
  REFERENCE_DRIVE_DB,
  REFERENCE_GROUP_ID,
  SPEED_OF_SOUND_MPS,
  createPointSource,
  createReferenceScene,
  createSpeakerMap,
  createTestSpeaker,
  singleBand,
} from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

// --- The contract of the spec -------------------------------------------------------------------

interface Place {
  readonly distanceM: number;
  readonly point: Vec3;
}
interface Band {
  readonly centerHz: number;
  readonly meanDb: number;
  readonly spreadDb: number;
  readonly weakest: { readonly db: number; readonly distanceM: number };
}
interface SplayFigures {
  readonly cost: number;
  readonly bands: readonly Band[];
}
type Strategy = 'free' | 'arcuate' | 'spiral';
interface Proposal {
  readonly array: LineArrayInstance;
  readonly before: SplayFigures;
  readonly after: SplayFigures;
}
interface AutoSplayModule {
  listSplayPlaces(
    scene: ProjectScene,
    array: LineArrayInstance,
    zoneIds: readonly string[],
  ): readonly Place[];
  evaluateSplay(
    scene: ProjectScene,
    array: LineArrayInstance,
    speakers: ReadonlyMap<string, SpeakerDefinition>,
    places: readonly Place[],
  ): SplayFigures;
  proposeSplay(
    scene: ProjectScene,
    array: LineArrayInstance,
    speakers: ReadonlyMap<string, SpeakerDefinition>,
    options: { zoneIds: readonly string[]; strategy: Strategy; keepTilt: boolean },
    onProgress?: (share: number) => void,
  ): Proposal | null;
}
interface Region {
  readonly gap: number;
  readonly fromM: number | null;
  readonly toM: number | null;
}
interface RegionsModule {
  listSplayRegions(
    scene: ProjectScene,
    array: LineArrayInstance,
    speakers: ReadonlyMap<string, SpeakerDefinition>,
  ): readonly Region[];
}

const AUTO_MODULE = '../../src/physics/auto-splay.js';
const REGIONS_MODULE = '../../src/physics/splay-regions.js';
const autoSplay = async (): Promise<AutoSplayModule> =>
  (await import(/* @vite-ignore */ AUTO_MODULE)) as AutoSplayModule;
const splayRegions = async (): Promise<RegionsModule> =>
  (await import(/* @vite-ignore */ REGIONS_MODULE)) as RegionsModule;

// --- Loudspeakers, arrays, zones ----------------------------------------------------------------

const rad = (deg: number): number => (deg * Math.PI) / 180;
const H = 0.25;
const EAR = 1.65;

/** Flat balloon: only the factor of the waveguide, 1/r and the air shape the level. */
function box(id: string, maxSplayDeg: number): SpeakerDefinition {
  return {
    ...createTestSpeaker({ id }),
    dimensionsMeters: { width: 0.4, height: H, depth: 0.3 },
    waveguideHeightM: H,
    maxSplayDeg,
  };
}
const MAX_SPLAY: Record<string, number> = { b10: 10, b4: 4, 'b2.5': 2.5 };
const SPEAKERS = createSpeakerMap(...Object.entries(MAX_SPLAY).map(([id, max]) => box(id, max)));

interface ArraySpec {
  readonly splays: readonly number[];
  readonly ids?: readonly string[];
  readonly gains?: readonly number[];
}

function arrayOf(
  { splays, ids, gains }: ArraySpec,
  patch: Partial<LineArrayInstance> = {},
): LineArrayInstance {
  return {
    id: 'la-1',
    name: 'Line L',
    dspGroupId: REFERENCE_GROUP_ID,
    setup: 'flown',
    position: { x: 0, y: 0, z: 6 },
    azimuthDeg: 0,
    tiltDeg: 0,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: splays.map((splayDeg, i) => ({
      speakerId: ids?.[i] ?? 'b10',
      splayDeg,
      ...(gains && { gainDb: gains[i] }),
    })),
    ...patch,
  };
}

/** A floor along +X: `zStart` at `xStart`, `zEnd` at `xEnd`. */
function zone(
  id: string,
  xStart: number,
  xEnd: number,
  patch: Partial<AudienceSurface> = {},
): AudienceSurface {
  return {
    id,
    name: id,
    role: 'audience',
    enabled: true,
    xStart,
    xEnd,
    yCenter: 0,
    widthStart: 10,
    widthEnd: 10,
    zStart: 0,
    zEnd: 0,
    earHeightM: EAR,
    ...patch,
  };
}

function sceneOf(
  array: LineArrayInstance,
  surfaces: readonly AudienceSurface[],
  groupGainDb = 0,
): ProjectScene {
  const scene = createReferenceScene({ emitters: [], band: singleBand(1000) });
  return {
    ...scene,
    surfaces,
    lineArrays: [array],
    dspGroups: scene.dspGroups.map((group) => ({
      ...group,
      dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, gainDb: groupGainDb, delayMs: 7 },
    })),
  };
}

/** Places of a level or one-slope floor from `x0` to `x1`, for an array at the origin along +X. */
function floorPlaces(x0: number, x1: number, floor: (d: number) => number = () => 0): Place[] {
  const places: Place[] = [];
  for (let n = Math.max(1, Math.ceil(2 * x0)); n <= 2 * x1; n++) {
    const d = n / 2;
    places.push({ distanceM: d, point: { x: d, y: 0, z: floor(d) + EAR } });
  }
  return places;
}

// --- The reference: own geometry, own sum, own figures and cost ---------------------------------

/** `level` weight of the cost of the spec. */
const LEVEL_WEIGHT = 0.5;
const CENTRES = [1000, 2000, 4000, 8000];
/** Five tones at equal steps of the logarithm in each third octave. */
const TONES = CENTRES.flatMap((centre) => [-2, -1, 0, 1, 2].map((i) => centre * 2 ** (i / 15)));
const WAVENUMBERS = TONES.map((f) => (2 * Math.PI * f) / SPEED_OF_SOUND_MPS);
/** Air loss in nepers of pressure per meter. */
const LOSSES = TONES.map(
  (f) => (computeAirAbsorptionDbPerMeter(f, DEFAULT_ATMOSPHERE) * Math.LN10) / 20,
);

/** A box in the vertical plane of the array: distance along the axis, height, tilt, amplitude. */
interface Front {
  readonly d: number;
  readonly z: number;
  readonly tiltDeg: number;
  readonly amplitude: number;
}

/**
 * Flown: from the front top edge down. Up of a box of tilt θ is (−sin θ, cos θ); each splay lowers the
 * tilt of the lower box, about the edge the two share.
 */
function frontsOf(
  topZ: number,
  tiltDeg: number,
  splays: readonly number[],
  gainsDb: readonly number[] = [],
): Front[] {
  let d = 0;
  let z = topZ;
  let tilt = tiltDeg;
  return splays.map((splay, i) => {
    if (i > 0) tilt -= splay;
    const upD = -Math.sin(rad(tilt));
    const upZ = Math.cos(rad(tilt));
    const front = {
      d: d - (H / 2) * upD,
      z: z - (H / 2) * upZ,
      tiltDeg: tilt,
      amplitude: 10 ** ((gainsDb[i] ?? 0) / 20),
    };
    d -= H * upD;
    z -= H * upZ;
    return front;
  });
}

interface OwnFigures {
  readonly cost: number;
  readonly level: number;
  readonly hole: number;
  readonly bands: readonly Band[];
}

/** One radiator per box: sin(u)/u with its sign, u = π·h·f/c·sin ε, times e^(−jkr)·air/r. */
function figuresOf(fronts: readonly Front[], places: readonly Place[]): OwnFigures {
  const levels = CENTRES.map(() => new Float64Array(places.length));
  const re = new Float64Array(TONES.length);
  const im = new Float64Array(TONES.length);
  const aims = fronts.map(({ tiltDeg }) => [Math.cos(rad(tiltDeg)), Math.sin(rad(tiltDeg))]);
  places.forEach(({ point }, p) => {
    re.fill(0);
    im.fill(0);
    // The places of this file lie in the vertical plane of the array
    const along = Math.hypot(point.x, point.y);
    fronts.forEach((front, i) => {
      const dd = along - front.d;
      const dz = point.z - front.z;
      const r = Math.sqrt(dd * dd + dz * dz);
      const sine = (dz * aims[i][0] - dd * aims[i][1]) / r;
      const perHz = ((Math.PI * H) / SPEED_OF_SOUND_MPS) * sine;
      for (let t = 0; t < TONES.length; t++) {
        const u = perHz * TONES[t];
        const factor = u === 0 ? 1 : Math.sin(u) / u;
        const size = (front.amplitude * factor * Math.exp(-LOSSES[t] * r)) / r;
        re[t] += size * Math.cos(WAVENUMBERS[t] * r);
        im[t] -= size * Math.sin(WAVENUMBERS[t] * r);
      }
    });
    for (let b = 0; b < CENTRES.length; b++) {
      let energy = 0;
      for (let t = 5 * b; t < 5 * b + 5; t++) energy += re[t] * re[t] + im[t] * im[t];
      levels[b][p] = REFERENCE_DRIVE_DB + 10 * Math.log10(energy / 5);
    }
  });
  let spread = 0;
  let level = 0;
  let deepest = 0;
  const bands = levels.map((values, b): Band => {
    let sum = 0;
    let lowest = 0;
    for (let p = 0; p < values.length; p++) {
      sum += values[p];
      if (values[p] < values[lowest]) lowest = p;
    }
    const meanDb = sum / values.length;
    let squares = 0;
    for (const value of values) squares += (value - meanDb) ** 2;
    const spreadDb = Math.sqrt(squares / values.length);
    spread += spreadDb / CENTRES.length;
    level += meanDb / CENTRES.length;
    deepest = Math.max(deepest, meanDb - values[lowest]);
    return {
      centerHz: CENTRES[b],
      meanDb,
      spreadDb,
      weakest: { db: values[lowest], distanceM: places[lowest].distanceM },
    };
  });
  const hole = 0.25 * Math.max(0, deepest - 6);
  return { cost: spread + hole - LEVEL_WEIGHT * level, level, hole, bands };
}

/**
 * The boxes of an array at another setting. Stacked: the tilt is that of the lowest box, each box above
 * is tilted up by the splay under it, and the front bottom edge of the lowest is the reference point.
 */
function frontsAt(array: LineArrayInstance, tiltDeg: number, gaps: readonly number[]): Front[] {
  const splays = [0, ...gaps];
  const gains = array.boxes.map(({ gainDb }) => (gainDb ?? 0) + array.trimGainDb);
  if (array.setup === 'flown') return frontsOf(array.position.z, tiltDeg, splays, gains);
  const topTilt = gaps.reduce((sum, v) => sum + v, tiltDeg);
  const hung = frontsOf(0, topTilt, splays, gains);
  const last = hung[hung.length - 1];
  // The front bottom edge of the lowest box: half a height down from its middle
  const edgeD = last.d + (H / 2) * Math.sin(rad(last.tiltDeg));
  const edgeZ = last.z - (H / 2) * Math.cos(rad(last.tiltDeg));
  return hung.map((f) => ({ ...f, d: f.d - edgeD, z: f.z - edgeZ + array.position.z }));
}

const ownFigures = (array: LineArrayInstance, places: readonly Place[]): OwnFigures =>
  figuresOf(
    frontsAt(
      array,
      array.tiltDeg,
      array.boxes.slice(1).map(({ splayDeg }) => splayDeg),
    ),
    places,
  );

const range = (from: number, to: number, step: number): number[] =>
  Array.from({ length: Math.floor((to - from) / step + 1e-9) + 1 }, (_, i) => from + i * step);

/** Every tilt of the spec. */
const TILTS = range(-45, 15, 0.5);

/** Limit of each gap: the least `maxSplayDeg` of the two boxes. */
const limitsOf = (array: LineArrayInstance): number[] =>
  array.boxes
    .slice(1)
    .map((b, i) => Math.min(MAX_SPLAY[array.boxes[i].speakerId], MAX_SPLAY[b.speakerId]));

/** All lists of gap angles, in steps of 0.5° within the limits. */
const allGaps = (limits: readonly number[]): number[][] =>
  limits.reduce<number[][]>(
    (lists, limit) => lists.flatMap((list) => range(0, limit, 0.5).map((v) => [...list, v])),
    [[]],
  );

/** Direction from the reference point to the place that it sees highest, degrees above level. */
const highOf = (array: LineArrayInstance, places: readonly Place[]): number =>
  (Math.max(...places.map((p) => Math.atan2(p.point.z - array.position.z, p.distanceM))) * 180) /
  Math.PI;

const clampTilt = (tiltDeg: number): number => Math.min(15, Math.max(-45, tiltDeg));

/** The lowest and highest tilt that may be proposed. */
function tiltEnds(array: LineArrayInstance, places: readonly Place[]): [number, number] {
  const high = highOf(array, places);
  return [clampTilt(Math.min(high, 0) - 10), clampTilt(high + 2)];
}

function tiltsOf(array: LineArrayInstance, places: readonly Place[]): number[] {
  const [least, most] = tiltEnds(array, places);
  return TILTS.filter((t) => t >= least && t <= most);
}

/** The spiral lists: gap k from 0 has a + b·k with b not negative, rounded to 0.5°. */
function spiralGaps(limits: readonly number[], halfUp: boolean): number[][] {
  const found = new Map<string, number[]>();
  const most = Math.max(...limits);
  for (const a of range(-1, most + 1, 0.5)) {
    for (const b of range(0, most, 0.25)) {
      const gaps = limits.map((_, k) => {
        const twice = 2 * (a + b * k);
        return (halfUp ? Math.floor(twice + 0.5) : Math.ceil(twice - 0.5)) / 2;
      });
      if (gaps.every((v, k) => v >= 0 && v <= limits[k])) found.set(gaps.join(), gaps);
    }
  }
  return [...found.values()];
}

const arcuateGaps = (limits: readonly number[]): number[][] =>
  range(0, Math.min(...limits), 0.5).map((v) => limits.map(() => v));

const gapsOf = (array: LineArrayInstance): number[] =>
  array.boxes.slice(1).map(({ splayDeg }) => splayDeg);

/** Lowest cost of every list of gaps over the tilts, key: the list. */
function searchAll(
  array: LineArrayInstance,
  places: readonly Place[],
  tilts: readonly number[],
): Map<string, number> {
  const costs = new Map<string, number>();
  for (const gaps of allGaps(limitsOf(array))) {
    let least = Infinity;
    for (const tilt of tilts) {
      const fronts = frontsAt(array, tilt, gaps);
      least = Math.min(least, figuresOf(fronts, places).cost);
    }
    costs.set(gaps.join(), least);
  }
  return costs;
}

const leastOf = (costs: Map<string, number>, lists: readonly number[][]): number =>
  Math.min(...lists.map((list) => costs.get(list.join()) ?? Infinity));

function expectFigures(actual: SplayFigures, expected: OwnFigures, label: string): void {
  expect(
    actual.bands.map((b) => b.centerHz),
    label,
  ).toEqual(CENTRES);
  actual.bands.forEach((band, b) => {
    const own = expected.bands[b];
    const name = `${label}, ${own.centerHz} Hz`;
    // 0.05 dB: the same formula on both sides; 32-bit frequencies, wavenumbers and levels
    expect(Math.abs(band.meanDb - own.meanDb), `${name} mean`).toBeLessThan(0.05);
    expect(Math.abs(band.spreadDb - own.spreadDb), `${name} spread`).toBeLessThan(0.05);
    expect(Math.abs(band.weakest.db - own.weakest.db), `${name} weakest`).toBeLessThan(0.1);
    expect(band.weakest.distanceM, `${name} distance`).toBeCloseTo(own.weakest.distanceM, 6);
  });
  expect(Math.abs(actual.cost - expected.cost), `${label} cost`).toBeLessThan(0.05);
}

describe('the references of this file', () => {
  const one: Front = { d: 0, z: 0, tiltDeg: 0, amplitude: 1 };
  /** On the axis of the box, where its factor is 1. */
  const at = (d: number): Place[] => [{ distanceM: d, point: { x: d, y: 0, z: 0 } }];

  it('adds two equal sources to +6.02 dB and loses 6.02 dB per doubling, plus the air', () => {
    const single = figuresOf([one], at(4)).bands[0];
    const double = figuresOf([one, one], at(4)).bands[0];
    expect(double.meanDb - single.meanDb).toBeCloseTo(6.0206, 4);
    // 1 kHz loses about 0.02 dB in 4 m of air
    const far = figuresOf([one], at(8)).bands[0];
    expect(single.meanDb - far.meanDb).toBeGreaterThan(6.02);
    expect(single.meanDb - far.meanDb).toBeLessThan(6.06);
    expect(single.meanDb).toBeCloseTo(REFERENCE_DRIVE_DB - 20 * Math.log10(4), 1);
  });

  it('gives no spread and no hole for one place, and half of the level back', () => {
    const own = figuresOf([one], at(4));
    expect(own.hole).toBe(0);
    expect(own.cost).toBeCloseTo(-0.5 * own.level, 9);
  });

  it('places boxes as `placeLineArrayBoxes` of F14 does, by hand', () => {
    const [top, low] = frontsOf(6, -30, [0, 60]);
    expect([top.d, top.z]).toEqual([
      expect.closeTo(-0.0625, 9),
      expect.closeTo(6 - 0.125 * Math.cos(rad(30)), 9),
    ]);
    // The lower box hangs plumb under the shared edge, turned to −90°
    expect(low.tiltDeg).toBe(-90);
    expect(low.z).toBeCloseTo(6 - 0.25 * Math.cos(rad(30)), 9);
    expect(low.d).toBeCloseTo(-0.25, 9);
  });

  it('stacks on the front bottom edge of the lowest box, the one above tilted up', () => {
    const stack = arrayOf(
      { splays: [0, 10] },
      { setup: 'stacked', tiltDeg: -10, position: { x: 0, y: 0, z: 1 } },
    );
    const [top, low] = frontsAt(stack, -10, [10]);
    expect([top.tiltDeg, low.tiltDeg]).toEqual([0, -10]);
    // Up the front of the lowest box from the reference point: (sin 10°, cos 10°)
    expect(low.d).toBeCloseTo(0.125 * Math.sin(rad(10)), 9);
    expect(low.z).toBeCloseTo(1 + 0.125 * Math.cos(rad(10)), 9);
    expect(top.d).toBeCloseTo(0.25 * Math.sin(rad(10)), 9);
    expect(top.z).toBeCloseTo(1 + 0.25 * Math.cos(rad(10)) + 0.125, 9);
  });
});

// --- AC1 ----------------------------------------------------------------------------------------

describe('AC1 · places', () => {
  async function expectPlaces(
    array: LineArrayInstance,
    surfaces: readonly AudienceSurface[],
    ids: readonly string[],
    expected: readonly (readonly [number, number, number, number])[],
  ): Promise<void> {
    const { listSplayPlaces } = await autoSplay();
    const actual = listSplayPlaces(sceneOf(array, surfaces), array, ids);
    expect(actual.map((p) => p.distanceM)).toEqual(expected.map(([d]) => expect.closeTo(d, 6)));
    actual.forEach(({ point }, i) => {
      const [, x, y, z] = expected[i];
      expect([point.x, point.y, point.z], `place ${i}`).toEqual([
        expect.closeTo(x, 6),
        expect.closeTo(y, 6),
        expect.closeTo(z, 6),
      ]);
    });
  }
  const short = arrayOf({ splays: [0, 0] });

  it('every 0.5 m from the reference point, inside the zone, in front of the array', async () => {
    // Reference point at x = 1: the zone from 2 to 4 is 1 to 3 m away
    await expectPlaces(
      arrayOf({ splays: [0, 0] }, { position: { x: 1, y: 0, z: 6 } }),
      [zone('a', 2, 4)],
      ['a'],
      [1, 1.5, 2, 2.5, 3].map((d) => [d, 1 + d, 0, EAR] as const),
    );
    // A zone that reaches behind the array counts in front of it only
    await expectPlaces(
      short,
      [zone('a', -5, 1)],
      ['a'],
      [0.5, 1].map((d) => [d, d, 0, EAR] as const),
    );
  });

  it('follows a slope and takes the higher side of a step', async () => {
    // 1 m up in 2 m
    await expectPlaces(
      short,
      [zone('a', 4, 6, { zEnd: 1 })],
      ['a'],
      [0, 1, 2, 3, 4].map((n) => [4 + n / 2, 4 + n / 2, 0, EAR + n / 4] as const),
    );
    const stepped = zone('a', 4, 6, {
      breaks: [
        { d: 1, z: 0 },
        { d: 1, z: 0.8 },
      ],
      zEnd: 0.8,
    });
    await expectPlaces(
      short,
      [stepped],
      ['a'],
      [
        [4, 4, 0, EAR],
        [4.5, 4.5, 0, EAR],
        [5, 5, 0, EAR + 0.8],
        [5.5, 5.5, 0, EAR + 0.8],
        [6, 6, 0, EAR + 0.8],
      ],
    );
  });

  it('follows the direction of the array and of a turned zone', async () => {
    // Front at (0, 3), depth 2 towards +Y
    const turned = zone('a', 0, 2, { yCenter: 3, orientationDeg: 90, zEnd: 1 });
    await expectPlaces(
      arrayOf({ splays: [0, 0] }, { azimuthDeg: 90 }),
      [turned],
      ['a'],
      [0, 1, 2, 3, 4].map((n) => [3 + n / 2, 0, 3 + n / 2, EAR + n / 4] as const),
    );
  });

  it('takes the chosen zones that the line crosses, in order of distance', async () => {
    const surfaces = [
      zone('far', 6, 7),
      zone('near', 2, 3),
      zone('beside', 2, 7, { yCenter: 20 }),
      zone('unchosen', 4, 5),
      zone('off', 8, 9, { enabled: false }),
      zone('behind', -6, -4),
    ];
    await expectPlaces(
      short,
      surfaces,
      ['far', 'near', 'beside', 'off', 'behind'],
      [2, 2.5, 3, 6, 6.5, 7].map((d) => [d, d, 0, EAR] as const),
    );
    await expectPlaces(short, surfaces, ['beside', 'off', 'behind'], []);
    await expectPlaces(short, surfaces, [], []);
  });
});

describe('AC1 · figures of a setting', () => {
  const array = arrayOf(
    { splays: [0, 2, 4.5, 7], gains: [0, -1, -2, -3] },
    { tiltDeg: -3, trimGainDb: 1.5 },
  );
  const places = floorPlaces(3, 25);
  /** The group gain of −4 dB comes on top of the trim and the gains of the boxes. */
  const expected = ownFigures({ ...array, trimGainDb: array.trimGainDb - 4 }, places);

  it('are the own sum: bands, mean, spread, weakest place, cost with its hole', async () => {
    const { evaluateSplay } = await autoSplay();
    // The case must have a hole, or the term is not tested
    expect(expected.hole).toBeGreaterThan(0.2);
    const scene = sceneOf(array, [zone('a', 3, 25)], -4);
    expectFigures(evaluateSplay(scene, array, SPEAKERS, places), expected, 'array');
  });

  it('are those of this array alone: no twin, no ground, no other source, muted or not', async () => {
    const { evaluateSplay } = await autoSplay();
    const muted = { ...array, muted: true, mirrorLeftRight: true, position: { x: 0, y: 3, z: 6 } };
    const moved = places.map(({ distanceM, point }) => ({ distanceM, point: { ...point, y: 3 } }));
    const scene = sceneOf(muted, [zone('a', 3, 25, { yCenter: 3 })], -4);
    const noisy: ProjectScene = {
      ...scene,
      reflectors: createReferenceScene({ emitters: [], band: singleBand(1000), groundFactor: 0.9 })
        .reflectors,
      pointSources: [createPointSource({ id: 'other', position: { x: 2, y: 3, z: 3 } })],
      lineArrays: [muted, { ...array, id: 'la-2' }],
    };
    // Seen from its own plane y = 3 the sum is that of the array at y = 0
    const own = figuresOf(
      frontsOf(
        6,
        -3,
        [0, 2, 4.5, 7],
        [0, -1, -2, -3].map((g) => g + 1.5 - 4),
      ),
      places,
    );
    expect(own.cost).toBeCloseTo(expected.cost, 9);
    expectFigures(evaluateSplay(noisy, muted, SPEAKERS, moved), own, 'alone');
  });
});

describe('AC1 · nothing to propose', () => {
  it('returns null without an audience zone on the axis', async () => {
    const { proposeSplay } = await autoSplay();
    const array = arrayOf({ splays: [0, 1, 2] });
    for (const [surfaces, zoneIds] of [
      [[], []],
      [[zone('a', 3, 9, { yCenter: 30 })], ['a']],
      [[zone('a', 3, 9)], []],
      [[zone('a', 3, 9, { enabled: false })], ['a']],
      [[zone('a', -9, -3)], ['a']],
    ] as const) {
      const scene = sceneOf(array, surfaces);
      for (const strategy of ['free', 'arcuate', 'spiral'] as const) {
        const options = { zoneIds, strategy, keepTilt: false };
        expect(proposeSplay(scene, array, SPEAKERS, options)).toBeNull();
      }
    }
  });
});

// --- AC2 ----------------------------------------------------------------------------------------

interface Case {
  readonly name: string;
  readonly array: LineArrayInstance;
  readonly floor: readonly [number, number];
  readonly keepTilt?: boolean;
}

/** Small limits and short floors keep every combination within seconds. */
const CASES: readonly Case[] = [
  {
    name: '3 boxes, limits 4°',
    array: arrayOf({ splays: [0, 0, 0], ids: ['b4', 'b4', 'b4'] }),
    floor: [3, 20],
  },
  {
    name: '4 boxes, limits 2.5°',
    array: arrayOf({ splays: [0, 0, 0, 0], ids: ['b2.5', 'b2.5', 'b2.5', 'b2.5'] }),
    floor: [3, 16],
  },
  {
    name: '3 boxes of unequal limits, tilt kept',
    array: arrayOf(
      { splays: [0, 1, 0.5], ids: ['b2.5', 'b4', 'b10'] },
      { tiltDeg: -6.25, position: { x: 0, y: 0, z: 4 } },
    ),
    floor: [2, 18],
    keepTilt: true,
  },
  {
    // The nearest ears are the highest, 29° up
    name: '3 boxes stacked on the floor',
    array: arrayOf(
      { splays: [0, 0, 0], ids: ['b4', 'b4', 'b4'] },
      { setup: 'stacked', position: { x: 0, y: 0, z: 0 } },
    ),
    floor: [3, 30],
  },
  {
    name: '3 boxes stacked at 1 m',
    array: arrayOf(
      { splays: [0, 0, 0], ids: ['b4', 'b4', 'b4'] },
      { setup: 'stacked', position: { x: 0, y: 0, z: 1 } },
    ),
    floor: [3, 30],
  },
  {
    name: '3 boxes flown under the ears',
    array: arrayOf(
      { splays: [0, 0, 0], ids: ['b4', 'b4', 'b4'] },
      { position: { x: 0, y: 0, z: 1.2 } },
    ),
    floor: [2, 20],
  },
];

const cache = new Map<string, { places: Place[]; costs: Map<string, number> }>();
function solved(test: Case): { places: Place[]; costs: Map<string, number> } {
  let found = cache.get(test.name);
  if (!found) {
    const places = floorPlaces(...test.floor);
    const tilts = test.keepTilt ? [test.array.tiltDeg] : tiltsOf(test.array, places);
    found = { places, costs: searchAll(test.array, places, tilts) };
    cache.set(test.name, found);
  }
  return found;
}

/** The proposal, checked against the own sum; its own cost. */
async function propose(
  array: LineArrayInstance,
  places: readonly Place[],
  floor: readonly [number, number],
  strategy: Strategy,
  keepTilt: boolean,
): Promise<{ result: Proposal; cost: number }> {
  const { proposeSplay } = await autoSplay();
  const scene = sceneOf(array, [zone('a', ...floor)]);
  const result = proposeSplay(scene, array, SPEAKERS, { zoneIds: ['a'], strategy, keepTilt });
  expect(result).not.toBeNull();
  const proposal = result as Proposal;
  const after = ownFigures(proposal.array, places);
  expectFigures(proposal.before, ownFigures(array, places), `${strategy} before`);
  expectFigures(proposal.after, after, `${strategy} after`);
  // Only the angles and the tilt change
  expect({ ...proposal.array, tiltDeg: 0, boxes: [] }).toEqual({
    ...array,
    tiltDeg: 0,
    boxes: [],
  });
  const without = ({ boxes }: LineArrayInstance): unknown =>
    boxes.map((b) => ({ ...b, splayDeg: 0 }));
  expect(without(proposal.array)).toEqual(without(array));
  if (keepTilt) expect(proposal.array.tiltDeg).toBe(array.tiltDeg);
  return { result: proposal, cost: after.cost };
}

describe('AC2 · against the best of all combinations', () => {
  describe.each(CASES)('$name', (test) => {
    const present = (): number => ownFigures(test.array, solved(test).places).cost;
    const run = (strategy: Strategy): Promise<{ result: Proposal; cost: number }> =>
      propose(test.array, solved(test).places, test.floor, strategy, test.keepTilt ?? false);
    const limits = limitsOf(test.array);

    it.each(['arcuate', 'spiral'] as const)('%s is exact', async (strategy) => {
      const readings =
        strategy === 'arcuate'
          ? [arcuateGaps(limits)]
          : [true, false].map((halfUp) => spiralGaps(limits, halfUp));
      const bests = readings.map((lists) =>
        Math.min(present(), leastOf(solved(test).costs, lists)),
      );
      const { result, cost } = await run(strategy);
      // 0.003: rounding of the levels of the solver when two settings are nearly as good
      expect(cost).toBeLessThan(Math.max(...bests) + 0.003);
      expect(cost).toBeGreaterThan(Math.min(...bests) - 1e-9);
      if (cost < present() - 1e-6) {
        expect(readings.flat().map(String)).toContain(String(gapsOf(result.array)));
      }
    });

    it('free is within 0.3 of the best', async () => {
      const best = Math.min(present(), leastOf(solved(test).costs, allGaps(limits)));
      const { cost } = await run('free');
      expect(cost).toBeLessThan(best + 0.3);
      expect(cost).toBeGreaterThan(best - 1e-9);
    });
  });

  it('keeps the present setting when it is better than every one of the strategy', async () => {
    const test: Case = {
      name: '3 boxes, limits 10°',
      array: arrayOf({ splays: [0, 0, 0] }),
      floor: [3, 30],
    };
    const { places, costs } = solved(test);
    const lists = arcuateGaps(limitsOf(test.array));
    // The best of all combinations, which is not one angle for all gaps
    const [gapList] = [...costs].sort((a, b) => a[1] - b[1])[0];
    const gaps = gapList.split(',').map(Number);
    const costAt = (t: number): number => figuresOf(frontsOf(6, t, [0, ...gaps]), places).cost;
    const tilt = tiltsOf(test.array, places).reduce((a, b) => (costAt(b) < costAt(a) ? b : a));
    const best = arrayOf({ splays: [0, ...gaps] }, { tiltDeg: tilt });
    // The case must be one: clearly better than the best arc
    expect(ownFigures(best, places).cost).toBeLessThan(leastOf(costs, lists) - 0.1);
    const { result } = await propose(best, places, test.floor, 'arcuate', false);
    expect(result.array.tiltDeg).toBe(tilt);
    expect(gapsOf(result.array)).toEqual(gaps);
  });
});

// --- AC3 ----------------------------------------------------------------------------------------

/** 30 arrays and floors, the same at every run: a failure names its case. */
const anyCases = () =>
  fc.sample(
    fc.record({
      ids: fc.array(fc.constantFrom('b4', 'b2.5'), { minLength: 2, maxLength: 4 }),
      splays: fc.array(
        fc.integer({ min: 0, max: 5 }).map((n) => n / 2),
        { minLength: 4, maxLength: 4 },
      ),
      tilt: fc.integer({ min: -48, max: 12 }).map((n) => n / 4),
      // A stack stands at 0 to 2 m; a flown array hangs at 1 to 8 m, under the ears too
      stacked: fc.boolean(),
      heightM: fc.integer({ min: 2, max: 16 }).map((n) => n / 2),
      near: fc.integer({ min: 1, max: 8 }),
      depth: fc.integer({ min: 4, max: 12 }),
      rise: fc.integer({ min: 0, max: 6 }).map((n) => n / 2),
      keepTilt: fc.boolean(),
    }),
    { numRuns: 30, seed: 1515 },
  );

describe('AC3 · 30 random arrays and floors', () => {
  it('never worse than now, free not worse than the others, limits, tilt, same twice', async () => {
    const { proposeSplay } = await autoSplay();
    const cases = await anyCases();
    expect(cases).toHaveLength(30);
    for (const [n, c] of cases.entries()) {
      const label = `case ${n}: ${JSON.stringify(c)}`;
      const array = arrayOf(
        { splays: c.splays.slice(0, c.ids.length), ids: c.ids },
        {
          tiltDeg: c.tilt,
          setup: c.stacked ? 'stacked' : 'flown',
          position: { x: 0, y: 0, z: c.stacked ? c.heightM / 4 : c.heightM },
        },
      );
      const far = c.near + c.depth;
      const places = floorPlaces(c.near, far, (d) => (c.rise * (d - c.near)) / c.depth);
      const scene = sceneOf(array, [zone('a', c.near, far, { zEnd: c.rise })]);
      const present = ownFigures(array, places).cost;
      const limits = limitsOf(array);
      const costs = new Map<Strategy, number>();
      for (const strategy of ['arcuate', 'spiral', 'free'] as const) {
        const options = { zoneIds: ['a'], strategy, keepTilt: c.keepTilt };
        const result = proposeSplay(scene, array, SPEAKERS, options);
        expect(result, label).not.toBeNull();
        const { array: next, after } = result as Proposal;
        const cost = ownFigures(next, places).cost;
        costs.set(strategy, cost);
        expect(Math.abs(after.cost - cost), label).toBeLessThan(0.05);
        expect(cost, `${label}, ${strategy}`).toBeLessThan(present + 0.003);
        if (c.keepTilt) expect(next.tiltDeg, label).toBe(c.tilt);
        const isPresent = next.tiltDeg === c.tilt && String(gapsOf(next)) === String(gapsOf(array));
        if (!isPresent) {
          gapsOf(next).forEach((v, i) => {
            expect(v, label).toBeGreaterThanOrEqual(0);
            expect(v, label).toBeLessThanOrEqual(limits[i]);
            expect(Number.isInteger(2 * v), label).toBe(true);
          });
          if (!c.keepTilt) {
            const [least, most] = tiltEnds(array, places);
            expect(next.tiltDeg, label).toBeGreaterThanOrEqual(least);
            expect(next.tiltDeg, label).toBeLessThanOrEqual(most);
            expect(next.tiltDeg, label).toBeGreaterThanOrEqual(-45);
            expect(next.tiltDeg, label).toBeLessThanOrEqual(15);
            expect(Number.isInteger(2 * next.tiltDeg), label).toBe(true);
          }
        }
        if (n < 8) expect(proposeSplay(scene, array, SPEAKERS, options), label).toEqual(result);
      }
      const free = costs.get('free') as number;
      for (const other of ['arcuate', 'spiral'] as const) {
        expect(free, `${label}, free against ${other}`).toBeLessThan(
          (costs.get(other) as number) + 0.003,
        );
      }
    }
  });
});

// --- AC4 ----------------------------------------------------------------------------------------

describe('AC4 · 8 boxes at 6 m over a flat floor to 30 m', () => {
  it('is 2 dB evener at 4 kHz than Curved over the same angle, and hardly quieter', async () => {
    const array = arrayOf({ splays: [0, 0, 0, 0, 0, 0, 0, 0] });
    const places = floorPlaces(3, 30);
    const { result } = await propose(array, places, [3, 30], 'free', false);
    const gaps = gapsOf(result.array);
    // Curved over the same total in steps of 0.5°, what is left over to the lowest gaps
    const steps = Math.round(2 * gaps.reduce((sum, v) => sum + v, 0));
    const curved = gaps.map((_, i) => (Math.floor(steps / 7) + (i >= 7 - (steps % 7) ? 1 : 0)) / 2);
    const own = ownFigures(result.array, places);
    const reference = figuresOf(frontsOf(6, result.array.tiltDeg, [0, ...curved]), places);
    expect(own.bands[2].spreadDb).toBeLessThan(reference.bands[2].spreadDb - 2);
    expect(own.level).toBeGreaterThan(reference.level - 3);
  });
});

// --- The tilt limit: no proposal over the heads -------------------------------------------------

const RAKE = (d: number): number => (d < 12 ? 0 : (3 * (d - 12)) / 8);

/** Cases that aimed over the audience with a level weight of 0.2 and every tilt. */
const AIMS = [
  { name: '8 boxes over 0 to 30 m', count: 8, floor: [0, 30] },
  { name: '8 boxes over 3 to 60 m', count: 8, floor: [3, 60] },
  { name: '3 boxes over 3 to 30 m', count: 3, floor: [3, 30] },
  { name: '4 boxes, rising from 12 m', count: 4, floor: [3, 20], rake: true },
] as const;

describe('the tilt limit', () => {
  it.each(AIMS)('aims no top box more than 2° over the highest place: $name', async (test) => {
    const { proposeSplay } = await autoSplay();
    const array = arrayOf({ splays: new Array<number>(test.count).fill(0) });
    const [near, far] = test.floor;
    const rake = 'rake' in test;
    const places = floorPlaces(near, far, rake ? RAKE : undefined);
    const surface = zone('a', near, far, rake ? { breaks: [{ d: 9, z: 0 }], zEnd: 3 } : {});
    const scene = sceneOf(array, [surface]);
    const high = highOf(array, places);
    for (const strategy of ['arcuate', 'spiral', 'free'] as const) {
      const options = { zoneIds: ['a'], strategy, keepTilt: false };
      const result = proposeSplay(scene, array, SPEAKERS, options) as Proposal;
      expect(result.array.tiltDeg, strategy).toBeLessThanOrEqual(high + 2);
      expect(result.array.tiltDeg, strategy).toBeGreaterThanOrEqual(high - 10);
      expectFigures(result.after, ownFigures(result.array, places), strategy);
    }
  });

  it('is within 3 dB of the loudest setting on the floor from 0 to 30 m', async () => {
    const array = arrayOf({ splays: new Array<number>(8).fill(0) });
    const places = floorPlaces(0, 30);
    const { result } = await propose(array, places, [0, 30], 'free', false);
    // The loudest that steps of one angle or of the tilt reach, from the proposal and from a J
    const level = (tilt: number, gaps: readonly number[]): number =>
      figuresOf(frontsOf(6, tilt, [0, ...gaps]), places).level;
    let loudest = -Infinity;
    for (const start of [
      { tilt: result.array.tiltDeg, gaps: gapsOf(result.array) },
      { tilt: -8.5, gaps: [0, 0, 0.5, 2, 1, 7, 10] },
    ]) {
      let { tilt, gaps } = start;
      let now = level(tilt, gaps);
      for (let moved = true; moved;) {
        moved = false;
        for (let i = -1; i < gaps.length; i++) {
          for (const step of [-0.5, 0.5]) {
            const nextTilt = i < 0 ? tilt + step : tilt;
            const next = gaps.map((v, k) => (k === i ? v + step : v));
            if (next.some((v) => v < 0 || v > 10) || nextTilt < -45 || nextTilt > 15) continue;
            const value = level(nextTilt, next);
            if (value > now + 1e-9) {
              [tilt, gaps, now, moved] = [nextTilt, next, value, true];
            }
          }
        }
      }
      loudest = Math.max(loudest, now);
    }
    expect(ownFigures(result.array, places).level).toBeGreaterThan(loudest - 3);
  });
});

// --- AC5 ----------------------------------------------------------------------------------------

/** Where the aim of a box meets the line of ears z = z0 + slope·(d − d0) for d in [d0, d1]. */
function aimAt(
  front: Front,
  [d0, d1, z0, z1]: readonly [number, number, number, number],
): number | null {
  const slope = (z1 - z0) / (d1 - d0);
  const tan = Math.tan(rad(front.tiltDeg));
  // front.z + (d − front.d)·tan = z0 + slope·(d − d0)
  const d = (z0 - slope * d0 - front.z + tan * front.d) / (tan - slope);
  return d >= d0 && d <= d1 && d >= front.d ? d : null;
}

describe('AC5 · regions between the aims of neighbours', () => {
  async function regionsOf(
    array: LineArrayInstance,
    surfaces: readonly AudienceSurface[],
  ): Promise<readonly Region[]> {
    const { listSplayRegions } = await splayRegions();
    return listSplayRegions(sceneOf(array, surfaces), array, SPEAKERS);
  }
  /** `fromM` is where the aim of box `gap` lands, `toM` that of the box under it. */
  function expectRegions(actual: readonly Region[], ends: readonly (number | null)[]): void {
    expect(actual.map((r) => r.gap)).toEqual(ends.slice(1).map((_, i) => i));
    actual.forEach((region, i) => {
      for (const [got, end] of [
        [region.fromM, ends[i]],
        [region.toM, ends[i + 1]],
      ]) {
        if (end === null) expect(got, `gap ${i}`).toBeNull();
        // 1 cm: the aim is searched to a tenth of a millimeter, the section reads centimeters
        else expect(Math.abs((got ?? NaN) - (end as number)), `gap ${i}`).toBeLessThan(0.01);
      }
    });
  }

  it('on a flat floor, from the aims by hand; neighbours touch', async () => {
    const array = arrayOf({ splays: [0, 4, 6, 8] }, { tiltDeg: -10 });
    const ends = frontsOf(6, -10, [0, 4, 6, 8]).map((f) => aimAt(f, [3, 40, EAR, EAR]));
    // By hand: the top box, 10° down from 5.877 m, comes down to 1.65 m after 4.227/tan 10° ≈ 24 m
    expect(ends[0]).toBeCloseTo(23.95, 1);
    expect(ends.every((end) => end !== null)).toBe(true);
    expectRegions(await regionsOf(array, [zone('a', 3, 40)]), ends);
  });

  it('gives null for an aim that passes over the audience', async () => {
    const array = arrayOf({ splays: [0, 4, 4, 6] }, { tiltDeg: 2 });
    // Tilts 2, −2, −6, −12: the first never comes down, the second lands beyond 50 m
    const ends = frontsOf(6, 2, [0, 4, 4, 6]).map((f) => aimAt(f, [3, 50, EAR, EAR]));
    expect(ends.map((end) => end === null)).toEqual([true, true, false, false]);
    expectRegions(await regionsOf(array, [zone('a', 3, 50)]), ends);
  });

  it('meets a slope, in the direction of the array', async () => {
    const array = arrayOf({ splays: [0, 3, 5] }, { tiltDeg: -1, azimuthDeg: 90 });
    const rake = zone('a', 5, 35, { orientationDeg: 90, xStart: 0, xEnd: 30, yCenter: 5, zEnd: 9 });
    const ends = frontsOf(6, -1, [0, 3, 5]).map((f) => aimAt(f, [5, 35, EAR, EAR + 9]));
    expect(ends.every((end) => end !== null)).toBe(true);
    expectRegions(await regionsOf(array, [rake]), ends);
  });

  it('has none for one box, and only nulls without an audience', async () => {
    expect(await regionsOf(arrayOf({ splays: [0] }), [zone('a', 3, 30)])).toEqual([]);
    const array = arrayOf({ splays: [0, 4, 4] }, { tiltDeg: -10 });
    expectRegions(await regionsOf(array, []), [null, null, null]);
  });
});
