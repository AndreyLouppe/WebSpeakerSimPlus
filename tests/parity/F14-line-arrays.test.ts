// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F14-line-arrays.md`, written from the spec before the
 * feature exists. Never adjust them to an implementation.
 *
 * AC1 places and angles, twin · AC2 the waveguide factor · AC3 level against distance and coverage ·
 * AC4 nothing changes without the new fields · AC5 presets, copy of a setup, mirror.
 *
 * Geometry. In the vertical plane of the array, D is along the azimuth and Z is up. A box with tilt θ
 * has its front axis at (cos θ, sin θ) and its top at (−sin θ, cos θ). Its front is a straight edge of
 * the height h of the box, from `frontTop` to `frontBottom = frontTop − h·top`, and `position` is the
 * middle of it. Neighbours share an edge. Positive tilt is up, so a splay angle lowers the tilt of the
 * lower box: θ(i) = θ(i−1) − splay(i). The first box has no splay.
 *
 * The names of the contract are declared here and loaded at run time, so that the tests of today's
 * behaviour run before the feature exists.
 */

import * as fc from 'fast-check';
import { DEFAULT_ATMOSPHERE, computeAirAbsorptionDbPerMeter } from 'stagebus/acoustics';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { getDemoPresetById } from '../../src/library/demo-presets.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import type { ProjectScene, SummationMode } from '../../src/model/project-types.js';
import { serializeProjectBundle } from '../../src/model/session-storage.js';
import type { ActiveRadiator } from '../../src/physics/radiator-expander.js';
import {
  evaluatePlanGrid,
  evaluatePointLevels,
  expandSceneRadiators,
} from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { evaluateVirtualMic } from '../../src/physics/virtual-mic-solver.js';
import { anyListeners, anyScene, forRandom } from './random-scenes.js';
import {
  REFERENCE_DRIVE_DB,
  SPEED_OF_SOUND_MPS,
  computeReferenceLevelsDb,
  createReferenceScene,
  createSpeakerMap,
  createStimulus,
  createTestSpeaker,
  singleBand,
  REFERENCE_GROUP_ID,
} from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

// --- The contract of the spec -------------------------------------------------------------------

interface Box {
  readonly speakerId: string;
  readonly splayDeg: number;
  readonly gainDb?: number;
}
interface LineArray {
  readonly id: string;
  readonly name: string;
  readonly dspGroupId: string;
  readonly setup: 'flown' | 'stacked';
  readonly position: Vec3;
  readonly azimuthDeg: number;
  readonly tiltDeg: number;
  readonly mirrorLeftRight: boolean;
  readonly trimGainDb: number;
  readonly trimDelayMs: number;
  readonly invertPolarity: boolean;
  readonly muted: boolean;
  readonly boxes: readonly Box[];
}
interface PlacedBox {
  readonly position: Vec3;
  readonly azimuthDeg: number;
  readonly tiltDeg: number;
  readonly frontTop: Vec3;
  readonly frontBottom: Vec3;
  readonly heightM: number;
}
interface LineArrayModule {
  placeLineArrayBoxes(
    array: LineArray,
    speakers: ReadonlyMap<string, SpeakerDefinition>,
  ): readonly PlacedBox[];
  applySplayPreset(
    boxes: readonly Box[],
    preset: 'straight' | 'curved' | 'J',
    totalDeg: number,
  ): readonly Box[];
  copySetup(from: LineArray, to: LineArray): LineArray;
}
interface WaveguideModule {
  waveguideFactor(
    heightM: number,
    sinElevation: number,
    frequencyHz: number,
    speedMps: number,
  ): number;
}

const LINE_MODULE = '../../src/physics/line-array.js';
const WAVEGUIDE_MODULE = '../../src/physics/waveguide.js';
const lineArray = async (): Promise<LineArrayModule> =>
  (await import(/* @vite-ignore */ LINE_MODULE)) as LineArrayModule;
const waveguide = async (): Promise<WaveguideModule> =>
  (await import(/* @vite-ignore */ WAVEGUIDE_MODULE)) as WaveguideModule;

// --- The test loudspeakers and projects ---------------------------------------------------------

const C = SPEED_OF_SOUND_MPS;
const rad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * A flat loudspeaker whose balloon is 0 dB in every direction, so that nothing but the waveguide
 * factor, 1/r and the air shapes the level. The scenes have no ground unless a test says so; the air
 * of the scene cannot be switched off, so the reference takes its absorption too.
 */
function boxSpeaker(id: string, heightM: number): SpeakerDefinition {
  return {
    ...createTestSpeaker({ id }),
    dimensionsMeters: { width: 0.4, height: heightM, depth: 0.3 },
    waveguideHeightM: heightM,
    maxSplayDeg: 10,
  } as SpeakerDefinition;
}

const H = 0.25;
const SPEAKERS = createSpeakerMap(boxSpeaker('box-8', H), boxSpeaker('box-12', 0.36));

const boxes = (splays: readonly number[], speakerId = 'box-8'): Box[] =>
  splays.map((splayDeg) => ({ speakerId, splayDeg }));

const straight = (count: number): Box[] => boxes(new Array<number>(count).fill(0));

function arrayOf(patch: Partial<LineArray> = {}): LineArray {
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
    boxes: straight(8),
    ...patch,
  };
}

interface SceneOptions {
  readonly frequencyHz?: number;
  readonly bandwidthOctaves?: number;
  readonly groundFactor?: number;
  readonly mode?: SummationMode;
}

function sceneOf(arrays: readonly LineArray[], options: SceneOptions = {}): ProjectScene {
  const scene = createReferenceScene({
    emitters: [],
    band: singleBand(options.frequencyHz ?? 1000, options.bandwidthOctaves),
    groundFactor: options.groundFactor,
  });
  return {
    ...scene,
    lineArrays: arrays,
    ...(options.mode && { summation: { mode: options.mode, transitionHz: 100 } }),
  } as ProjectScene;
}

const levels = (scene: ProjectScene, points: readonly Vec3[]): number[] =>
  Array.from(evaluatePointLevels(scene, SPEAKERS, points));

// --- The references: own geometry, plain sums ---------------------------------------------------

/** A box front in the world: its middle, its upward direction, its height and its amplitude. */
interface Front {
  readonly mid: Vec3;
  readonly up: Vec3;
  readonly heightM: number;
  readonly amplitude: number;
}

const along = (p: Vec3, direction: Vec3, t: number): Vec3 => ({
  x: p.x + t * direction.x,
  y: p.y + t * direction.y,
  z: p.z + t * direction.z,
});

/** The geometry of the header, for a flown array, box by box from its front top edge. */
function flownFronts(array: LineArray): Front[] {
  const azimuth = rad(array.azimuthDeg);
  let edge = array.position;
  let tiltDeg = array.tiltDeg;
  return array.boxes.map((box, i) => {
    if (i > 0) tiltDeg -= box.splayDeg;
    const tilt = rad(tiltDeg);
    const up = {
      x: -Math.sin(tilt) * Math.cos(azimuth),
      y: -Math.sin(tilt) * Math.sin(azimuth),
      z: Math.cos(tilt),
    };
    const heightM = box.speakerId === 'box-12' ? 0.36 : H;
    const front = {
      mid: along(edge, up, -heightM / 2),
      up,
      heightM,
      amplitude: 10 ** (((box.gainDb ?? 0) + array.trimGainDb) / 20),
    };
    edge = along(edge, up, -heightM);
    return front;
  });
}

/** The image of a front in the ground at z = 0: its places and its directions change their z. */
const groundImage = (front: Front, reflectionFactor: number): Front => ({
  ...front,
  mid: { ...front.mid, z: -front.mid.z },
  up: { ...front.up, z: -front.up.z },
  amplitude: front.amplitude * reflectionFactor,
});

/**
 * Line reference. A flat, evenly driven vertical line is a row of equal small sources; here
 * `elements` point sources per box along its front, each with 1/`elements` of the box, its own exact
 * distance r and e^(−jkr)/r. No far-field assumption and no directivity formula. The air loss of each
 * element is that of its own distance.
 */
function lineSumDb(
  fronts: readonly Front[],
  point: Vec3,
  frequencyHz: number,
  { elements = 200, air = true } = {},
): number {
  const k = (2 * Math.PI * frequencyHz) / C;
  const loss = air
    ? (computeAirAbsorptionDbPerMeter(frequencyHz, DEFAULT_ATMOSPHERE) * Math.LN10) / 20
    : 0;
  let re = 0;
  let im = 0;
  for (const front of fronts) {
    for (let n = 0; n < elements; n++) {
      const at = along(front.mid, front.up, ((n + 0.5) / elements - 0.5) * front.heightM);
      const r = Math.hypot(point.x - at.x, point.y - at.y, point.z - at.z);
      const size = (front.amplitude * Math.exp(-loss * r)) / (elements * r);
      re += size * Math.cos(k * r);
      im -= size * Math.sin(k * r);
    }
  }
  return REFERENCE_DRIVE_DB + 10 * Math.log10(re * re + im * im);
}

/**
 * The acoustic model of the spec, box by box: one radiator at the middle of the front, its pressure
 * times sin(u)/u with its sign, u = π·h·f/c·sin ε, where sin ε is the part of the unit vector to the
 * point along the top of the box (for a reflection, along the top of the image).
 */
function boxSumDb(fronts: readonly Front[], point: Vec3, frequencyHz: number): number {
  const k = (2 * Math.PI * frequencyHz) / C;
  const loss = (computeAirAbsorptionDbPerMeter(frequencyHz, DEFAULT_ATMOSPHERE) * Math.LN10) / 20;
  let re = 0;
  let im = 0;
  for (const { mid, up, heightM, amplitude } of fronts) {
    const d = { x: point.x - mid.x, y: point.y - mid.y, z: point.z - mid.z };
    const r = Math.hypot(d.x, d.y, d.z);
    const sinElevation = (d.x * up.x + d.y * up.y + d.z * up.z) / r;
    const u = ((Math.PI * heightM * frequencyHz) / C) * sinElevation;
    const factor = u === 0 ? 1 : Math.sin(u) / u;
    const size = (amplitude * factor * Math.exp(-loss * r)) / r;
    re += size * Math.cos(k * r);
    im -= size * Math.sin(k * r);
  }
  return REFERENCE_DRIVE_DB + 10 * Math.log10(re * re + im * im);
}

/** Mean energy of a band of a pink spectrum: equal steps of the logarithm of the frequency. */
function bandDb(
  level: (frequencyHz: number) => number,
  centerHz: number,
  octaves: number,
  count: number,
): number {
  let energy = 0;
  for (let i = 0; i < count; i++) {
    energy += 10 ** (level(centerHz * 2 ** (((i + 0.5) / count - 0.5) * octaves)) / 10);
  }
  return 10 * Math.log10(energy / count);
}

/**
 * Compares the points whose expected level is at most `windowDb` below the loudest: deeper, a tiny
 * error of the sum is many decibels.
 */
function expectClose(
  actual: readonly number[],
  expected: readonly number[],
  { limitDb, windowDb, label }: { limitDb: number; windowDb: number; label: string },
): void {
  const loudest = Math.max(...expected);
  let worst = 0;
  let at = -1;
  expected.forEach((value, i) => {
    if (value < loudest - windowDb) return;
    const gap = Math.abs(actual[i] - value);
    // Not a number counts as wrong
    if (!(gap <= worst)) [worst, at] = [gap, i];
  });
  expect(
    worst,
    `${label}, point ${at}: expected ${expected[at]?.toFixed(2)}, got ${actual[at]?.toFixed(2)}`,
  ).toBeLessThanOrEqual(limitDb);
}

/** Points on a half circle in the vertical plane at azimuth `azimuthDeg` around `centre`. */
function arc(centre: Vec3, distanceM: number, anglesDeg: number[], azimuthDeg = 0): Vec3[] {
  return anglesDeg.map((angle) => ({
    x: centre.x + distanceM * Math.cos(rad(angle)) * Math.cos(rad(azimuthDeg)),
    y: centre.y + distanceM * Math.cos(rad(angle)) * Math.sin(rad(azimuthDeg)),
    z: centre.z + distanceM * Math.sin(rad(angle)),
  }));
}

const range = (from: number, to: number, step: number): number[] =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

describe('the references of this file', () => {
  const one: Front = {
    mid: { x: 0, y: 0, z: 0 },
    up: { x: 0, y: 0, z: 1 },
    heightM: 1e-6,
    amplitude: 1,
  };
  const dry = (fronts: Front[], d: number): number =>
    lineSumDb(fronts, { x: d, y: 0, z: 0 }, 1000, { air: false });

  it('adds two equal sources to +6.02 dB and loses 6.02 dB per doubling', () => {
    expect(dry([one], 1)).toBeCloseTo(REFERENCE_DRIVE_DB, 6);
    expect(dry([one, one], 4) - dry([one], 4)).toBeCloseTo(6.0206, 4);
    expect(dry([one], 4) - dry([one], 8)).toBeCloseTo(6.0206, 4);
  });

  it('agrees with the box model for one box far away', () => {
    // Fraunhofer: 100 m is far beyond h²f/c = 1.5 m, so the line of one box is its sinc pattern
    const box = { ...one, heightM: H };
    for (const angle of [0, 3, 7, 15]) {
      const [p] = arc(one.mid, 100, [angle]);
      expect(boxSumDb([box], p, 8000)).toBeCloseTo(lineSumDb([box], p, 8000), 1);
    }
  });
});

// --- AC1 ----------------------------------------------------------------------------------------

/** cos and sin of 15° and 30°, for the hand values. */
const [C15, S15, C30, S30] = [0.9659258263, 0.2588190451, 0.8660254038, 0.5];

function expectPlace(actual: Vec3, expected: readonly number[], label: string): void {
  expect(actual.x, `${label} x`).toBeCloseTo(expected[0], 7);
  expect(actual.y, `${label} y`).toBeCloseTo(expected[1], 7);
  expect(actual.z, `${label} z`).toBeCloseTo(expected[2], 7);
}

describe('AC1 · places and angles of the boxes', () => {
  it('hangs a flown array below its front top edge', async () => {
    const { placeLineArrayBoxes } = await lineArray();
    const placed = placeLineArrayBoxes(
      arrayOf({ position: { x: 1, y: 2, z: 6 }, boxes: straight(3) }),
      SPEAKERS,
    );
    expect(placed.map((box) => box.tiltDeg)).toEqual([0, 0, 0]);
    expect(placed.map((box) => box.heightM)).toEqual([H, H, H]);
    placed.forEach((box, i) => {
      expect(box.azimuthDeg).toBeCloseTo(0, 9);
      expectPlace(box.frontTop, [1, 2, 6 - i * H], `top ${i}`);
      expectPlace(box.position, [1, 2, 6 - (i + 0.5) * H], `middle ${i}`);
      expectPlace(box.frontBottom, [1, 2, 6 - (i + 1) * H], `bottom ${i}`);
    });
  });

  it('opens downwards, each box turned about the edge it shares', async () => {
    const { placeLineArrayBoxes } = await lineArray();
    // Azimuth 90°: D is along +Y. The splay of the first box counts for nothing
    const placed = placeLineArrayBoxes(
      arrayOf({ position: { x: 3, y: 1, z: 6 }, azimuthDeg: 90, boxes: boxes([7, 15, 15]) }),
      SPEAKERS,
    );
    expect(placed.map((box) => box.tiltDeg)).toEqual([0, -15, -30]);
    // Box 2 goes down by h·(cos 15°) and back by h·(sin 15°), box 3 by h·cos 30° and h·sin 30°
    const d2 = -H * S15;
    const z2 = 5.75 - H * C15;
    const d3 = d2 - H * S30;
    const z3 = z2 - H * C30;
    expectPlace(placed[0].position, [3, 1, 5.875], 'middle 0');
    expectPlace(placed[1].frontTop, [3, 1, 5.75], 'top 1');
    expectPlace(placed[1].position, [3, 1 + d2 / 2, (5.75 + z2) / 2], 'middle 1');
    expectPlace(placed[2].frontTop, [3, 1 + d2, z2], 'top 2');
    expectPlace(placed[2].position, [3, 1 + (d2 + d3) / 2, (z2 + z3) / 2], 'middle 2');
    expectPlace(placed[2].frontBottom, [3, 1 + d3, z3], 'bottom 2');
  });

  it('tucks the lower edge back when the frame tilts down', async () => {
    const { placeLineArrayBoxes } = await lineArray();
    // Azimuth −90°: D is along −Y. Tilt −30°: down the front is (−sin 30°, −cos 30°) in (D, Z)
    const placed = placeLineArrayBoxes(
      arrayOf({
        position: { x: 0, y: 0, z: 4 },
        azimuthDeg: -90,
        tiltDeg: -30,
        boxes: straight(2),
      }),
      SPEAKERS,
    );
    expect(placed.map((box) => box.tiltDeg)).toEqual([-30, -30]);
    expectPlace(placed[0].position, [0, 0.5 * H * S30, 4 - 0.5 * H * C30], 'middle 0');
    expectPlace(placed[1].position, [0, 1.5 * H * S30, 4 - 1.5 * H * C30], 'middle 1');
    expectPlace(placed[1].frontBottom, [0, 2 * H * S30, 4 - 2 * H * C30], 'bottom 1');
  });

  it('stacks from the front bottom edge of the lowest box, listed from the top', async () => {
    const { placeLineArrayBoxes } = await lineArray();
    const list: Box[] = [
      { speakerId: 'box-8', splayDeg: 7 },
      { speakerId: 'box-8', splayDeg: 15 },
      { speakerId: 'box-12', splayDeg: 0 },
    ];
    // The tilt is that of the lowest box. The middle one opens 0° from it, the top one is 15° above
    const placed = placeLineArrayBoxes(
      arrayOf({ setup: 'stacked', position: { x: 2, y: -1, z: 0 }, boxes: list }),
      SPEAKERS,
    );
    expect(placed.map((box) => box.tiltDeg)).toEqual([15, 0, 0]);
    expect(placed.map((box) => box.heightM)).toEqual([H, H, 0.36]);
    expectPlace(placed[2].frontBottom, [2, -1, 0], 'bottom 2');
    expectPlace(placed[2].position, [2, -1, 0.18], 'middle 2');
    expectPlace(placed[1].position, [2, -1, 0.36 + H / 2], 'middle 1');
    expectPlace(placed[0].frontBottom, [2, -1, 0.61], 'bottom 0');
    expectPlace(placed[0].position, [2 - 0.5 * H * S15, -1, 0.61 + 0.5 * H * C15], 'middle 0');
    expectPlace(placed[0].frontTop, [2 - H * S15, -1, 0.61 + H * C15], 'top 0');
  });

  const radiatorsOf = (array: LineArray): ActiveRadiator[] =>
    expandSceneRadiators(sceneOf([array]), SPEAKERS);
  /** Columns of the row-major basis: the front axis and the top of the box. */
  const axisOf = ({ basis }: ActiveRadiator): number[] => [basis[0], basis[3], basis[6]];
  const topOf = ({ basis }: ActiveRadiator): number[] => [basis[2], basis[5], basis[8]];

  it('makes one radiator per box, and a twin of its own for a pair', () => {
    const array = arrayOf({
      position: { x: 1, y: 3, z: 6 },
      azimuthDeg: -20,
      tiltDeg: -4,
      boxes: boxes([0, 3, 5]),
    });
    const fronts = flownFronts(array);
    const single = radiatorsOf(array);
    expect(single.map((r) => r.sourceId)).toEqual(['la-1', 'la-1', 'la-1']);

    const pair = radiatorsOf({ ...array, mirrorLeftRight: true });
    expect(pair).toHaveLength(6);
    for (const [sourceId, side] of [
      ['la-1', 1],
      ['la-1-mirror', -1],
    ] as const) {
      const own = pair.filter((r) => r.sourceId === sourceId);
      expect(own).toHaveLength(3);
      own.forEach((r, i) => {
        const { mid, up } = fronts[i];
        const tilt = rad([-4, -7, -12][i]);
        const azimuth = rad(-20);
        expectPlace(r.position, [mid.x, side * mid.y, mid.z], `${sourceId} box ${i}`);
        const axis = [
          Math.cos(tilt) * Math.cos(azimuth),
          side * Math.cos(tilt) * Math.sin(azimuth),
          Math.sin(tilt),
        ];
        axisOf(r).forEach((value, k) => expect(value).toBeCloseTo(axis[k], 9));
        [up.x, side * up.y, up.z].forEach((value, k) => expect(topOf(r)[k]).toBeCloseTo(value, 9));
      });
    }
    expect(new Set(pair.map((r) => r.id)).size).toBe(6);
  });

  it('makes no radiator for a muted array', () => {
    expect(radiatorsOf(arrayOf())).toHaveLength(8);
    expect(radiatorsOf(arrayOf({ muted: true }))).toHaveLength(0);
  });

  it('adds the boxes of an array with their phase, and its twin in power when asked', () => {
    const array = arrayOf({ position: { x: 0, y: 3, z: 6 }, tiltDeg: -5 });
    const mirrored = arrayOf({ position: { x: 0, y: -3, z: 6 }, tiltDeg: -5 });
    const points = [
      { x: 8, y: 0, z: 1.5 },
      { x: 14, y: 2, z: 1.5 },
      { x: 20, y: -5, z: 3 },
    ];
    // Summation "power": sources add in power, the boxes of one array still with their phase
    const scene = sceneOf([{ ...array, mirrorLeftRight: true }], {
      frequencyHz: 500,
      mode: 'power',
    });
    const expected = points.map((p) => {
      const each = [array, mirrored].map((a) => boxSumDb(flownFronts(a), p, 500));
      return 10 * Math.log10(10 ** (each[0] / 10) + 10 ** (each[1] / 10));
    });
    // 0.02 dB: the same formula on both sides, only the rounding of 32-bit levels and tables
    expectClose(levels(scene, points), expected, {
      limitDb: 0.02,
      windowDb: 30,
      label: 'pair in power',
    });
  });
});

// --- AC2 ----------------------------------------------------------------------------------------

describe('AC2 · the factor of the waveguide', () => {
  it('is the direct sum of 2000 points along the line, with its sign', async () => {
    const { waveguideFactor } = await waveguide();
    let lowest = 0;
    for (const heightM of [0.05, H, 0.36]) {
      for (const f of [20, 250, 1000, 4000, 8000, 16000, 20000]) {
        for (const sine of [-1, -0.7, -0.2, 0, 0.05, 0.15, 0.3, 0.5, 1]) {
          // Far field of a line: each point at height z leads by k·z·sin ε; the middle is at z = 0,
          // so the imaginary parts cancel and the sum is real
          let sum = 0;
          for (let n = 0; n < 2000; n++) {
            const z = ((n + 0.5) / 2000 - 0.5) * heightM;
            sum += Math.cos(((2 * Math.PI * f) / C) * z * sine) / 2000;
          }
          lowest = Math.min(lowest, sum);
          // Midpoint rule: relative error (k·h/2000·sin ε)²/24 ≤ 2e-4 here
          const factor = waveguideFactor(heightM, sine, f, C);
          expect(Math.abs(factor - sum), `h ${heightM}, ${f} Hz, sin ${sine}`).toBeLessThan(3e-4);
        }
      }
    }
    // The sum does reach into the negative side lobe, whose floor is −0.217
    expect(lowest).toBeLessThan(-0.2);
  });
});

/** Middle of the front of a straight, flown, level array of `count` boxes of 0.25 m. */
const middleOf = (array: LineArray): Vec3 => ({
  ...array.position,
  z: array.position.z - (array.boxes.length * H) / 2,
});

describe('AC2 · a straight array against one line of its height', () => {
  const array = arrayOf();
  const fronts = flownFronts(array);

  /*
   * The spec asks ±0.3 dB down to −15 dB, near and far. One box is a sinc only in its own far field:
   * nearer, the distance to its middle is not the distance to its ends. The own sums of this file
   * differ by more than 0.3 dB (up to 1.7 dB at 8 kHz and 4 m, 0.56 dB at 8 m) below about
   * 10·h²·f/c: 13.8 m at 8 kHz, 7.3 m at 4 kHz, 3.4 m at 2 kHz. So the near distance starts there.
   * It is still inside the near field of the whole array (h_array²·f/2c = 47 m at 8 kHz).
   */
  it.each([
    [250, 1],
    [500, 1],
    [1000, 2],
    [2000, 4],
    [4000, 8],
    [8000, 16],
  ])('%i Hz, from %i m', (frequencyHz, nearM) => {
    const scene = sceneOf([array], { frequencyHz });
    for (const distanceM of [nearM, 2 * nearM, 64]) {
      for (const azimuthDeg of [0, 35]) {
        const points = arc(middleOf(array), distanceM, range(-60, 60, 1), azimuthDeg);
        expectClose(
          levels(scene, points),
          points.map((p) => lineSumDb(fronts, p, frequencyHz)),
          { limitDb: 0.3, windowDb: 15, label: `${distanceM} m at ${azimuthDeg}°` },
        );
      }
    }
  });

  /** A tilted, curved array with unequal gains, seen off its vertical plane. */
  const curved = arrayOf({
    position: { x: 1, y: 2, z: 7 },
    azimuthDeg: 25,
    tiltDeg: 3,
    trimGainDb: -2,
    boxes: [0, 2, 3.5, 4, 6, 8].map((splayDeg, i) => ({
      speakerId: i < 3 ? 'box-8' : 'box-12',
      splayDeg,
      gainDb: -i,
    })),
  });
  const audience: Vec3[] = [3, 6, 10, 18, 30].flatMap((x) =>
    [-4, 1, 6].flatMap((y) => [0.5, 1.6, 4].map((z) => ({ x, y, z }))),
  );

  it.each([500, 2000, 4000, 8000])('each box with its sign and place, %i Hz', (frequencyHz) => {
    const expected = audience.map((p) => boxSumDb(flownFronts(curved), p, frequencyHz));
    // 0.02 dB: the same formula on both sides, only the rounding of 32-bit levels and tables
    expectClose(levels(sceneOf([curved], { frequencyHz }), audience), expected, {
      limitDb: 0.02,
      windowDb: 30,
      label: `${frequencyHz} Hz`,
    });
  });

  it.each([500, 2000, 4000, 8000])('in the reflection too, %i Hz', (frequencyHz) => {
    const low = { ...curved, position: { x: 1, y: 2, z: 4 } };
    const direct = flownFronts(low);
    const all = [...direct, ...direct.map((front) => groundImage(front, 0.9))];
    const scene = sceneOf([low], { frequencyHz, groundFactor: 0.9 });
    expectClose(
      levels(scene, audience),
      audience.map((p) => boxSumDb(all, p, frequencyHz)),
      { limitDb: 0.02, windowDb: 30, label: `${frequencyHz} Hz with ground` },
    );
  });

  it('in the response of a microphone too', () => {
    const frequencies = [250, 1000, 2000, 4000, 8000];
    const direct = flownFronts(curved);
    const all = [...direct, ...direct.map((front) => groundImage(front, 0.9))];
    const scene = sceneOf([curved], { groundFactor: 0.9 });
    for (const position of [
      { x: 6, y: 1, z: 1.6 },
      { x: 18, y: 6, z: 1.6 },
    ]) {
      const mic = { id: 'mic', name: 'mic', color: '#fff', enabled: true, position };
      const response = evaluateVirtualMic(mic, scene, SPEAKERS, Float32Array.from(frequencies));
      expectClose(
        Array.from(response.magnitudeDbSpl),
        frequencies.map((f) => boxSumDb(all, position, f)),
        { limitDb: 0.02, windowDb: 30, label: 'microphone' },
      );
    }
  });
});

// --- AC3 ----------------------------------------------------------------------------------------

/** Loss per doubling of the distance: the least-squares slope over 200 equal ratios. */
function dbPerDoubling(levelAt: (distancesM: number[]) => number[], from: number, to: number) {
  const distances = range(0, 200, 1).map((i) => from * (to / from) ** (i / 200));
  const x = distances.map(Math.log2);
  const y = levelAt(distances);
  const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;
  const [mx, my] = [mean(x), mean(y)];
  let sxy = 0;
  let sxx = 0;
  x.forEach((value, i) => {
    sxy += (value - mx) * (y[i] - my);
    sxx += (value - mx) ** 2;
  });
  return -sxy / sxx;
}

describe('AC3 · level against distance on the axis of a straight array', () => {
  const array = arrayOf();
  const fronts = flownFronts(array);
  const { z } = middleOf(array);
  const HEIGHT = 8 * H;

  /*
   * Theory (Urban, Heil, Bauman, "Wavefront Sculpture Technology"): a line of height H is a
   * cylindrical wave up to the border distance H²/(2λ) = H²·f/(2c) and a spherical one beyond:
   * 11.7 m at 2 kHz and 23.3 m at 4 kHz for H = 2 m. Near it the level ripples (from 1/4 to 1/2 of
   * the border it even rises), so "3 dB per doubling" is the mean over the two doublings from 1/8 to
   * 1/2 of the border: 2.96 dB at 2 kHz and 2.74 dB at 4 kHz by the line sum below. From 2 to 8 times
   * the border the same sum gives 5.92 dB. The air is taken out, at the loss on the axis.
   */
  it.each([2000, 4000])('about 3 dB near and 6 dB far at %i Hz', (frequencyHz) => {
    const border = (HEIGHT * HEIGHT * frequencyHz) / (2 * C);
    const air = computeAirAbsorptionDbPerMeter(frequencyHz, DEFAULT_ATMOSPHERE);
    const onAxis = (d: number): Vec3 => ({ x: d, y: 0, z });
    const line = (distances: number[]): number[] =>
      distances.map((d) => lineSumDb(fronts, onAxis(d), frequencyHz, { air: false }));
    const solver = (distances: number[]): number[] =>
      levels(sceneOf([array], { frequencyHz }), distances.map(onAxis)).map(
        (level, i) => level + air * distances[i],
      );
    for (const [from, to, low, high] of [
      [border / 8, border / 2, 2.5, 3.3],
      [2 * border, 8 * border, 5.7, 6.1],
    ]) {
      const expected = dbPerDoubling(line, from, to);
      expect(expected).toBeGreaterThan(low);
      expect(expected).toBeLessThan(high);
      // 0.15 dB: the box model and the line differ by 0.07 dB per doubling on the near range
      expect(Math.abs(dbPerDoubling(solver, from, to) - expected)).toBeLessThan(0.15);
    }
  });
});

describe('AC3 · a curved array covers its total angle', () => {
  // Seven splay angles of 4°: the first box aims at 0°, the last at −28°
  const array = arrayOf({ boxes: boxes([0, 4, 4, 4, 4, 4, 4, 4]) });
  const fronts = flownFronts(array);
  const centre = fronts.reduce(
    (sum, { mid }) => ({ x: sum.x + mid.x / 8, y: 0, z: sum.z + mid.z / 8 }),
    { x: 0, y: 0, z: 0 },
  );
  const points = arc(centre, 16, range(-28, 0, 1));
  const spread = (list: number[]): number => {
    const mean = 10 * Math.log10(list.reduce((a, v) => a + 10 ** (v / 10), 0) / list.length);
    return Math.max(...list.map((v) => Math.abs(v - mean)));
  };

  /*
   * "Within ±3 dB": every third-octave level, at 16 m and from the aim of the top box to the aim of
   * the lowest, is within 3 dB of their energy mean. By the line sum the largest gap is 1.2 dB.
   */
  it.each([4000, 8000])('within ±3 dB at %i Hz', (frequencyHz) => {
    const expected = points.map((p) =>
      bandDb((f) => lineSumDb(fronts, p, f, { elements: 100 }), frequencyHz, 1 / 3, 40),
    );
    expect(spread(expected)).toBeLessThan(2);
    // The same angle is far from covered by a straight array, so the limit can fail
    const flat = flownFronts(arrayOf());
    const narrow = points.map((p) =>
      bandDb((f) => lineSumDb(flat, p, f, { elements: 100 }), frequencyHz, 1 / 3, 40),
    );
    expect(spread(narrow)).toBeGreaterThan(6);

    const actual = levels(sceneOf([array], { frequencyHz, bandwidthOctaves: 1 / 3 }), points);
    expect(spread(actual)).toBeLessThan(3);
    const model = points.map((p) => bandDb((f) => boxSumDb(fronts, p, f), frequencyHz, 1 / 3, 200));
    /*
     * 0.2 dB: the same formula, but two rules of integration over the band. A rule that takes the
     * level as linear in dB between two frequencies is about 0.1 dB off where a box has a zero; one
     * that misses the change of sign there (a turn of the phase by π) is 0.6 dB off.
     */
    expectClose(actual, model, { limitDb: 0.2, windowDb: 30, label: 'third octave' });
  });
});

// --- AC4 ----------------------------------------------------------------------------------------

describe('AC4 · nothing changes without line arrays and without the field', () => {
  const builtins = getBuiltinSpeakerMap();
  const preset = (): ProjectScene => ({
    ...getDemoPresetById('club-cardioid-pa').createScene(),
    broadbandPrecision: 1,
  });

  // Figures of the code of 2026-12-26, before F14. 0.001 dB: rounding of 32-bit levels and of exp
  it('keeps the map and a response of a demo project', () => {
    for (const scene of [preset(), { ...preset(), lineArrays: [] } as ProjectScene]) {
      const grid = evaluatePlanGrid(scene, builtins, 2);
      expect([grid.cols, grid.rows]).toEqual([13, 8]);
      for (const [cell, level] of [
        [3, 103.7421],
        [26, 98.1302],
        [49, 105.5657],
        [72, 105.843],
        [95, 104.5322],
      ]) {
        expect(Math.abs(grid.splDb[cell] - level), `cell ${cell}`).toBeLessThan(0.001);
      }
      const mic = evaluateVirtualMic(
        scene.virtualMics[0],
        scene,
        builtins,
        Float32Array.of(63, 250, 1000, 4000, 8000),
      );
      [122.9398, 107.8362, 103.5553, 111.023, 111.986].forEach((level, i) =>
        expect(Math.abs(mic.magnitudeDbSpl[i] - level), `bin ${i}`).toBeLessThan(0.001),
      );
      expect(Math.abs(mic.broadbandSplADb - 107.9923)).toBeLessThan(0.001);
    }
  });

  it('writes no line arrays into a project that has none', () => {
    const text = serializeProjectBundle(preset(), DEFAULT_COLORMAP_CONFIG, []);
    expect(text).not.toMatch(/lineArrays|waveguideHeightM|maxSplayDeg/);
  });

  it('gives the same levels with an empty list as without it, on any project', async () => {
    await forRandom(fc.tuple(anyScene, anyListeners), ([scene, points]) => {
      const empty = { ...scene, lineArrays: [] } as ProjectScene;
      expect(evaluatePointLevels(empty, builtins, points)).toEqual(
        evaluatePointLevels(scene, builtins, points),
      );
    });
  });

  it('leaves a loudspeaker without a waveguide height, or with a damaged one, as it was', () => {
    const emitters = [
      { id: 'a', position: { x: 0, y: 1, z: 3 }, speakerId: 'tall' },
      { id: 'b', position: { x: 0, y: -2, z: 4 }, speakerId: 'tall' },
    ];
    const scene = createReferenceScene({ emitters, band: singleBand(4000), groundFactor: 0.9 });
    const points = [
      { x: 2, y: 0, z: 1.5 },
      { x: 9, y: 3, z: 0.5 },
      { x: 25, y: -6, z: 6 },
    ];
    const expected = computeReferenceLevelsDb(emitters, points, createStimulus([4000], [1]), {
      groundFactor: 0.9,
    });
    const tall: SpeakerDefinition = {
      ...createTestSpeaker({ id: 'tall' }),
      dimensionsMeters: { width: 0.4, height: 1, depth: 0.3 },
    };
    for (const waveguideHeightM of [undefined, 0, -1, Number.NaN, '0.5', null]) {
      const speaker = { ...tall, waveguideHeightM } as unknown as SpeakerDefinition;
      const actual = evaluatePointLevels(scene, createSpeakerMap(speaker), points);
      expected.forEach((level, i) =>
        expect(
          Math.abs(actual[i] - level),
          `height ${String(waveguideHeightM)}, point ${i}`,
        ).toBeLessThan(0.001),
      );
    }
  });
});

// --- AC5 ----------------------------------------------------------------------------------------

describe('AC5 · presets', () => {
  const marked = (count: number): Box[] =>
    range(1, count, 1).map((i) => ({
      speakerId: i % 2 ? 'box-8' : 'box-12',
      splayDeg: 2,
      gainDb: -i,
    }));
  const splaysOf = (list: readonly Box[]): number[] => list.map((box) => box.splayDeg);
  const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);

  /** Loudspeakers and gains stay, angles are steps of 0.5°, the first box has none. */
  function expectAngles(result: readonly Box[], given: readonly Box[], totalDeg: number): number[] {
    expect(result.map(({ speakerId, gainDb }) => ({ speakerId, gainDb }))).toEqual(
      given.map(({ speakerId, gainDb }) => ({ speakerId, gainDb })),
    );
    const [first, ...gaps] = splaysOf(result);
    expect(first).toBe(0);
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(gap * 2), `${gap} is a step of 0.5`).toBe(true);
    }
    expect(sum(gaps)).toBeCloseTo(totalDeg, 9);
    return gaps;
  }

  it('straight: every angle 0', async () => {
    const { applySplayPreset } = await lineArray();
    const given = marked(6);
    expectAngles(applySplayPreset(given, 'straight', 30), given, 0);
  });

  it('curved: the same angle everywhere, with the exact total', async () => {
    const { applySplayPreset } = await lineArray();
    const given = marked(8);
    expect(expectAngles(applySplayPreset(given, 'curved', 28), given, 28)).toEqual(
      new Array<number>(7).fill(4),
    );
    for (const total of [0, 3, 20, 33.5, 70]) {
      const gaps = expectAngles(applySplayPreset(given, 'curved', total), given, total);
      // 20° over 7 gaps is not a step: the angles differ by one step at most
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(0.5);
    }
  });

  it.each([
    // n boxes, n − 1 gaps: the first ⌈n/2⌉ at 0, then 1, 2, 3 … parts of the total
    [6, 15, [0, 0, 0, 5, 10]],
    [8, 24, [0, 0, 0, 0, 4, 8, 12]],
    [12, 30, [0, 0, 0, 0, 0, 0, 2, 4, 6, 8, 10]],
  ])('J with %i boxes over %i°', async (count, total, expected) => {
    const { applySplayPreset } = await lineArray();
    const given = marked(count);
    expect(expectAngles(applySplayPreset(given, 'J', total), given, total)).toEqual(expected);
  });

  it('J keeps the exact total where the parts are no steps', async () => {
    const { applySplayPreset } = await lineArray();
    const given = marked(8);
    const gaps = expectAngles(applySplayPreset(given, 'J', 10), given, 10);
    expect(gaps.slice(0, 4)).toEqual([0, 0, 0, 0]);
    // The parts are 10/6, 20/6 and 30/6: each within a step of its share, and never shrinking
    gaps.slice(4).forEach((gap, k) => {
      expect(Math.abs(gap - (10 * (k + 1)) / 6)).toBeLessThanOrEqual(0.5);
      expect(gap).toBeGreaterThanOrEqual(gaps[3 + k]);
    });
  });

  it('leaves a single box at 0', async () => {
    const { applySplayPreset } = await lineArray();
    for (const preset of ['straight', 'curved', 'J'] as const) {
      expect(splaysOf(applySplayPreset(marked(1), preset, 10))).toEqual([0]);
    }
  });
});

describe('AC5 · copy of a setup', () => {
  it('takes boxes, angles, gains, setup, tilt and height, and nothing else', async () => {
    const { copySetup } = await lineArray();
    const from = arrayOf({
      setup: 'stacked',
      position: { x: 1, y: 2, z: 0.8 },
      azimuthDeg: 10,
      tiltDeg: -3,
      trimGainDb: -4,
      trimDelayMs: 5,
      invertPolarity: true,
      boxes: [
        { speakerId: 'box-8', splayDeg: 0, gainDb: -2 },
        { speakerId: 'box-12', splayDeg: 6.5 },
      ],
    });
    const to = arrayOf({
      id: 'la-2',
      name: 'Line R',
      dspGroupId: 'other',
      position: { x: 7, y: -4, z: 9 },
      azimuthDeg: -30,
      tiltDeg: 2,
      mirrorLeftRight: true,
      muted: true,
    });
    const before = structuredClone({ from, to });
    expect(copySetup(from, to)).toEqual({
      ...to,
      setup: 'stacked',
      tiltDeg: -3,
      position: { x: 7, y: -4, z: 0.8 },
      boxes: from.boxes,
    });
    expect({ from, to }).toEqual(before);
  });
});
