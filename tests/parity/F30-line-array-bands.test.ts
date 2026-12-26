// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F30-line-array-bands.md`, written from the spec before the
 * feature exists. Never adjust them to an implementation.
 *
 * AC1 one array on a flat floor · AC2 ground, twin, number and kind of the boxes, places beside the
 * axis · AC3 other loudspeakers, summation, delay, filter, phase data · AC4 maps and points agree ·
 * AC5 nothing changes without a waveguide · AC6 the simplest case of seed −948871871.
 *
 * Two references. The first adds up closed-form rays (`reference-field.ts`), with the waveguide factor
 * written here; it needs flat loudspeakers. The second is the mean of pure tones of
 * `evaluatePointLevels`, which take another path than a band and are proven in F14; it follows every
 * loudspeaker and every setting. The first section checks both against known answers and each other.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SOURCE_DSP_CONFIG, type SourceDspConfig } from 'stagebus/dsp';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type {
  LineArrayInstance,
  PointSourceInstance,
  ProjectScene,
  SummationMode,
} from '../../src/model/project-types.js';
import { placeLineArrayBoxes } from '../../src/physics/line-array.js';
import {
  evaluatePlanGrid,
  evaluatePointLevels,
  evaluateSectionGrid,
  type LevelEvaluationOptions,
} from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { meanOfTonesDb } from './line-array-tones.js';
import {
  REFERENCE_DRIVE_DB,
  REFERENCE_GROUP_ID,
  SPEED_OF_SOUND_MPS,
  compareLevels,
  computeReferenceLevelsDb,
  createBandStimulus,
  createReferenceScene,
  createSpeakerMap,
  createTestSpeaker,
  listPlanReceptors,
  listSectionReceptors,
  singleBand,
  type Emitter,
} from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

const THIRD = 1 / 3;
/** The limit of the spec. */
const LIMIT_DB = 0.1;
/** The spec: places down to 30 dB under the loudest one. */
const WINDOW_DB = 30;
/** Enough for the paths of these scenes: the first section measures it against 6000. */
const FREQUENCIES = 1500;

const builtins = getBuiltinSpeakerMap();

/** A box whose balloon is 0 dB everywhere, so that only the waveguide shapes its level. */
function boxSpeaker(id: string, heightM: number, base = createTestSpeaker({ id })) {
  const dimensionsMeters = { width: 0.7, height: heightM, depth: 0.4 };
  return { ...base, dimensionsMeters, waveguideHeightM: heightM, maxSplayDeg: 10 };
}

/** The heights of the two built-in boxes. */
const SMALL = boxSpeaker('flat-box-8', 0.25);
const LARGE = boxSpeaker('flat-box-12', 0.36);
const flat = createSpeakerMap(SMALL, LARGE);

interface ArrayShape extends Partial<LineArrayInstance> {
  readonly speakerId?: string;
  /** Angle of each box to the one above. */
  readonly splays?: readonly number[];
}

function arrayOf({ speakerId = SMALL.id, splays = EVEN, ...patch }: ArrayShape = {}) {
  const array: LineArrayInstance = {
    id: 'line',
    name: 'Line',
    dspGroupId: REFERENCE_GROUP_ID,
    setup: 'flown',
    position: { x: 0, y: 0, z: 7 },
    azimuthDeg: 0,
    tiltDeg: 0,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: splays.map((splayDeg) => ({ speakerId, splayDeg })),
  };
  return { ...array, ...patch };
}

const same = (count: number, splayDeg: number): number[] =>
  new Array<number>(count).fill(splayDeg).fill(0, 0, 1);
const STRAIGHT = same(8, 0);
const EVEN = same(8, 2);
const UNEVEN = [0, 0.5, 1, 1.5, 3, 4, 6, 8];

interface SceneShape {
  readonly arrays: readonly LineArrayInstance[];
  /** Flat, omnidirectional loudspeakers beside the arrays. */
  readonly others?: readonly Emitter[];
  readonly centerHz: number;
  readonly octaves?: number;
  readonly groundFactor?: number;
  readonly mode?: SummationMode;
  readonly transitionHz?: number;
}

function sceneOf(shape: SceneShape): ProjectScene {
  const { arrays, others = [], centerHz, octaves, groundFactor, mode, transitionHz = 250 } = shape;
  return {
    ...createReferenceScene({
      emitters: others,
      band: singleBand(centerHz, octaves),
      groundFactor,
    }),
    lineArrays: arrays,
    ...(mode && { summation: { mode, transitionHz } }),
  };
}

/** sin(u)/u, with u = π·h·f/c·sin ε, ε above the plane of the box: its direct sum is in F14. */
function boxFactor(heightM: number, sinElevation: number, frequencyHz: number): number {
  const u = ((Math.PI * heightM * frequencyHz) / SPEED_OF_SOUND_MPS) * sinElevation;
  return u === 0 ? 1 : Math.sin(u) / u;
}

const RAD = Math.PI / 180;

/** The boxes of an array and of its twin as emitters: places and tops from F14, the rest from here. */
function boxEmitters(array: LineArrayInstance): Emitter[] {
  const sides = array.mirrorLeftRight ? [1, -1] : [1];
  return sides.flatMap((side) =>
    placeLineArrayBoxes(array, flat).map(({ position, frontTop, frontBottom, heightM }, i) => {
      const top = {
        x: (frontTop.x - frontBottom.x) / heightM,
        y: (side * (frontTop.y - frontBottom.y)) / heightM,
        z: (frontTop.z - frontBottom.z) / heightM,
      };
      return {
        id: `${array.id}/${side}/${i}`,
        sourceId: `${array.id}/${side}`,
        position: { ...position, y: side * position.y },
        gainDb: array.trimGainDb + (array.boxes[i].gainDb ?? 0),
        delayMs: array.trimDelayMs,
        invertPolarity: array.invertPolarity,
        // The angles are those of an emitter aimed along +X, so they give the direction of the ray
        response: (frequencyHz, polarDeg, meridianDeg) => {
          const [polar, meridian] = [polarDeg * RAD, meridianDeg * RAD];
          const sinElevation =
            Math.cos(polar) * top.x +
            Math.sin(polar) * (Math.cos(meridian) * top.y + Math.sin(meridian) * top.z);
          return { re: boxFactor(heightM, sinElevation, frequencyHz), im: 0 };
        },
      };
    }),
  );
}

/** Share of the energy that is summed with phase, written out again from F02. */
function shareOf({ mode = 'coherent', transitionHz = 250 }: SceneShape): (hz: number) => number {
  if (mode !== 'hybrid') return () => (mode === 'power' ? 0 : 1);
  return (frequencyHz) => {
    const u = Math.max(-0.5, Math.min(0.5, Math.log2(frequencyHz / transitionHz)));
    return 0.5 * (1 - Math.sin(Math.PI * u));
  };
}

function closedFormDb(
  shape: SceneShape,
  places: readonly Vec3[],
  count: number = FREQUENCIES,
): number[] {
  const { arrays, others = [], centerHz, octaves = 0, groundFactor } = shape;
  return computeReferenceLevelsDb(
    [...arrays.flatMap(boxEmitters), ...others],
    places,
    createBandStimulus(centerHz, octaves, count),
    { groundFactor, coherentShare: shareOf(shape) },
  );
}

/** 3000 frequencies for an octave with a reflection or a twin, as the spec says. */
const countFor = ({ octaves, groundFactor, arrays }: SceneShape): number =>
  octaves === 1 && (groundFactor || arrays.some((a) => a.mirrorLeftRight))
    ? 2 * FREQUENCIES
    : FREQUENCIES;

function expectRight(shape: SceneShape, places: readonly Vec3[], limitDb = LIMIT_DB): void {
  const actual = evaluatePointLevels(sceneOf(shape), flat, places);
  const gap = compareLevels(
    closedFormDb(shape, places, countFor(shape)),
    actual,
    places,
    WINDOW_DB,
  );
  expect(gap.compared).toBeGreaterThan(places.length / 3);
  expect(gap.worstDb, gap.report).toBeLessThanOrEqual(limitDb);
}

/** The same with the mean of tones, for loudspeakers and settings that have no closed form here. */
function expectMeanOfTones(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  places: readonly Vec3[],
  count = FREQUENCIES,
): void {
  const expected = meanOfTonesDb(scene, speakers, places, count);
  const actual = evaluatePointLevels(scene, speakers, places);
  const gap = compareLevels(expected, actual, places, WINDOW_DB);
  expect(gap.compared).toBeGreaterThan(places.length / 3);
  expect(gap.worstDb, gap.report).toBeLessThanOrEqual(LIMIT_DB);
}

const EAR_M = 1.65;
const row = (from: number, to: number, count: number, y = 0): Vec3[] =>
  Array.from({ length: count }, (_, i) => ({
    x: from + ((to - from) * i) / (count - 1),
    y,
    z: EAR_M,
  }));
/** The places of the table of the spec, in front of an array at y = 0. */
const FLOOR = row(4, 40, 57);

/**
 * Places for a pair at y = ±5: across the plane of symmetry, where at 1 kHz the twins are half a
 * wavelength apart about 0.3 m from it and almost cancel, and out to the side of one array.
 */
const ACROSS: Vec3[] = [4, 7, 13, 26].flatMap((x) =>
  [0, 0.02, 0.05, 0.12, 0.3, 0.55, 2, 5, 9, 14].map((y) => ({ x, y, z: EAR_M })),
);
const PAIR = { mirrorLeftRight: true, position: { x: 0, y: 5, z: 7 }, azimuthDeg: -6 };

// --- The references -----------------------------------------------------------------------------

describe('the references of this file', () => {
  const place = [{ x: 100, y: 0, z: 0 }];

  it('give the known levels of one and of two sources', () => {
    const one = arrayOf({ splays: [0], position: { x: 0, y: 0, z: 0.125 } });
    const levelOf = (at: Vec3[], ...arrays: LineArrayInstance[]): number =>
      computeReferenceLevelsDb(arrays.flatMap(boxEmitters), at, noAir)[0];
    // On the axis the factor is 1. The air is left out, for the figures of the free field
    const noAir = { ...createBandStimulus(8000, 1, 500), airLossDbPerM: new Float64Array(500) };
    expect(levelOf([{ x: 1, y: 0, z: 0 }], one)).toBeCloseTo(REFERENCE_DRIVE_DB, 9);
    expect(levelOf(place, one)).toBeCloseTo(REFERENCE_DRIVE_DB - 40, 9);
    expect(levelOf(place, one, one) - levelOf(place, one)).toBeCloseTo(6.0206, 4);
    const inPower = computeReferenceLevelsDb(
      [one, { ...one, id: 'other' }].flatMap(boxEmitters),
      place,
      noAir,
      { coherentShare: shareOf({ arrays: [], centerHz: 0, mode: 'power' }) },
    )[0];
    expect(inPower - levelOf(place, one)).toBeCloseTo(3.0103, 4);
  });

  /**
   * One tilted box against 400 small sources along its front, without any formula of a directivity.
   * At 100 m, far beyond h²·f/c = 5.8 m. The angles pass the zeros of the factor inside the band.
   */
  it.each([-1, 4, 9, 15, 25])('give a row of small sources seen at %i degrees', (angle) => {
    const box = arrayOf({ speakerId: LARGE.id, splays: [0], tiltDeg: -angle });
    const [{ frontTop, frontBottom, position }] = placeLineArrayBoxes(box, flat);
    const at = (a: number, b: number, t: number): number => a + (b - a) * t;
    const line = Array.from({ length: 400 }, (_, i): Emitter => {
      const t = (i + 0.5) / 400;
      return {
        id: `part-${i}`,
        gainDb: -20 * Math.log10(400),
        position: {
          x: at(frontTop.x, frontBottom.x, t),
          y: 0,
          z: at(frontTop.z, frontBottom.z, t),
        },
      };
    });
    const far = [{ x: 100, y: 0, z: position.z }];
    const stimulus = createBandStimulus(16000, 1, 300);
    const [expected] = computeReferenceLevelsDb(line, far, stimulus);
    const [actual] = computeReferenceLevelsDb(boxEmitters(box), far, stimulus);
    // 0.02 dB: the row is finite, and its ends are not at the distance of its middle
    expect(Math.abs(actual - expected)).toBeLessThan(0.02);
    if (angle > 0) expect(actual).toBeLessThan(REFERENCE_DRIVE_DB - 40 - 10);
  });

  /** The longest paths of this file: at worst places, a denser sum changes nothing that matters. */
  it.each<SceneShape>([
    { arrays: [arrayOf()], centerHz: 16000, octaves: 1 },
    { arrays: [arrayOf(PAIR)], centerHz: 16000, octaves: THIRD, groundFactor: 0.9 },
    { arrays: [arrayOf(PAIR)], centerHz: 16000, octaves: 1, groundFactor: 0.9 },
  ])('use enough frequencies, case %#', (shape) => {
    const places = ACROSS.filter((_, i) => i % 2 === 0);
    const gap = compareLevels(
      closedFormDb(shape, places, 6000),
      closedFormDb(shape, places, countFor(shape)),
      places,
      WINDOW_DB,
    );
    expect(gap.worstDb, gap.report).toBeLessThan(0.01);
  });

  it('agree with each other', () => {
    const shape: SceneShape = {
      arrays: [arrayOf({ ...PAIR, tiltDeg: -3, splays: UNEVEN })],
      others: [{ id: 'fill', position: { x: 1, y: 1, z: 1 }, gainDb: -6, delayMs: 7 }],
      centerHz: 8000,
      octaves: THIRD,
      groundFactor: 0.8,
      mode: 'hybrid',
      transitionHz: 8000,
    };
    const gap = compareLevels(
      closedFormDb(shape, ACROSS, 400),
      meanOfTonesDb(sceneOf(shape), flat, ACROSS, 400),
      ACROSS,
      WINDOW_DB,
    );
    // The same frequencies in both; 0.005 dB is for levels of 32 bits and the sine of the solver
    expect(gap.worstDb, gap.report).toBeLessThan(0.005);
  });
});

// --- AC1 ----------------------------------------------------------------------------------------

/**
 * The bands of AC1 to AC3 are not a full grid: 24 defects planted in the integral showed which cases find something
 * that the others miss. Each width still stands at each of 1, 2, 4, 8 and 16 kHz, and the random law of
 * `random-scenes.test.ts` covers what lies between.
 */
describe('AC1 · one array of 8 boxes on a flat floor', () => {
  it.each([
    ['straight', STRAIGHT, 1000, THIRD],
    ['straight', STRAIGHT, 2000, THIRD],
    ['straight', STRAIGHT, 4000, THIRD],
    ['straight', STRAIGHT, 8000, THIRD],
    ['straight', STRAIGHT, 16000, THIRD],
    ['2° each', EVEN, 8000, 1],
    ['2° each', EVEN, 16000, 1],
    ['uneven', UNEVEN, 4000, THIRD],
    ['uneven', UNEVEN, 16000, 1],
  ])('%s %j, %i Hz, %d octave', (_name, splays, centerHz, octaves) => {
    expectRight({ arrays: [arrayOf({ splays })], centerHz, octaves }, FLOOR);
  });

  it.each([
    [4000, THIRD],
    [8000, 1],
    [16000, THIRD],
  ])('the built-in box, %i Hz, %d octave', (centerHz, octaves) => {
    const scene = sceneOf({
      arrays: [arrayOf({ speakerId: 'builtin-line-8-100' })],
      centerHz,
      octaves,
    });
    expectMeanOfTones(scene, builtins, FLOOR);
  });
});

// --- AC2 ----------------------------------------------------------------------------------------

describe('AC2 · ground, twin, boxes, and places beside the axis', () => {
  const GROUND = { groundFactor: 0.9 };

  it.each([
    [1000, THIRD],
    [16000, 1],
  ])('with the ground, %i Hz, %d octave', (centerHz, octaves) => {
    const places = FLOOR.filter((_, i) => i % 2 === 0);
    expectRight({ arrays: [arrayOf()], centerHz, octaves, ...GROUND }, places);
  });

  it.each([
    [1000, THIRD],
    [2000, THIRD],
    [8000, 1],
    [16000, THIRD],
  ])('with a twin, %i Hz, %d octave', (centerHz, octaves) => {
    expectRight({ arrays: [arrayOf(PAIR)], centerHz, octaves }, ACROSS);
  });

  it.each([
    [1000, 1],
    [4000, THIRD],
    [16000, 1],
  ])('with both, %i Hz, %d octave', (centerHz, octaves) => {
    const places = ACROSS.filter((_, i) => i % 2 === (centerHz === 1000 ? 0 : 1));
    expectRight({ arrays: [arrayOf(PAIR)], centerHz, octaves, ...GROUND }, places);
  });

  /** Few places for the many rays of 24 boxes: the first rows, the middle, far, and beside. */
  const FEW: Vec3[] = [
    ...row(3, 9, 4),
    ...row(14, 45, 3),
    ...row(3, 30, 4, 7),
    { x: 1, y: 3, z: EAR_M },
    { x: 8, y: -6, z: 4 },
    { x: 12, y: 1, z: 9 },
  ];

  it.each([
    [1, 4000, 1],
    [1, 16000, THIRD],
    [24, 2000, 1],
    [24, 8000, THIRD],
    [24, 16000, 1],
  ])('%i boxes of 0.36 m, %i Hz, %s octave', (count, centerHz, octaves) => {
    const array = arrayOf({
      speakerId: LARGE.id,
      splays: same(count, 1.5),
      position: { x: 0, y: 0, z: 11 },
      tiltDeg: 2,
    });
    expectRight({ arrays: [array], centerHz, octaves, ...GROUND }, FEW);
    expectRight(
      { arrays: [{ ...array, ...PAIR, position: { x: 0, y: 5, z: 11 } }], centerHz, octaves },
      FEW,
    );
  });

  it('a stacked array with mixed boxes, gains and inverted polarity', () => {
    const array = arrayOf({
      setup: 'stacked',
      position: { x: 1, y: 4, z: 0.6 },
      mirrorLeftRight: true,
      azimuthDeg: 10,
      tiltDeg: 1,
      trimGainDb: -3,
      invertPolarity: true,
      boxes: [0, 3, 5, 2, 7].map((splayDeg, i) => ({
        speakerId: i < 3 ? SMALL.id : LARGE.id,
        splayDeg,
        gainDb: -i,
      })),
    });
    for (const octaves of [THIRD, 1]) {
      expectRight({ arrays: [array], centerHz: 8000, octaves, ...GROUND }, FEW);
    }
  });

  /** The limits of the settings: the highest waveguide, and angles that aim at the ground and up. */
  it('a waveguide of 1 m and of 5 cm', () => {
    for (const heightM of [1, 0.05]) {
      const speaker = boxSpeaker('extreme', heightM);
      const array = arrayOf({ speakerId: speaker.id, splays: [0, 15, 15, 15], tiltDeg: 10 });
      const speakers = new Map([...flat, [speaker.id, speaker]]);
      const scene = sceneOf({ arrays: [array], centerHz: 12500, octaves: THIRD, ...GROUND });
      expectMeanOfTones(scene, speakers, FEW);
    }
  });

  it.each([
    ['builtin-line-8-100', 8, 4000, THIRD],
    ['builtin-line-12-90', 8, 16000, THIRD],
    ['builtin-line-12-90', 24, 8000, THIRD],
  ])('a pair of the built-in %s, %i boxes, %i Hz', (speakerId, count, centerHz, octaves) => {
    const array = arrayOf({
      ...PAIR,
      speakerId,
      splays: same(count, 2),
      position: { x: 0, y: 5, z: 9 },
    });
    const scene = sceneOf({ arrays: [array], centerHz, octaves, ...GROUND });
    expectMeanOfTones(scene, builtins, FEW);
  });
});

// --- AC3 ----------------------------------------------------------------------------------------

describe('AC3 · beside ordinary loudspeakers, with every way to add up', () => {
  // Quiet enough that the array counts everywhere: it is 20 dB weaker in the first rows than on its axis
  const others: Emitter[] = [
    { id: 'fill', position: { x: 1, y: 1.5, z: 1 }, gainDb: -26, delayMs: 3.2 },
    { id: 'side', position: { x: 2, y: -8, z: 3 }, gainDb: -22, invertPolarity: true },
  ];
  const arrays = [arrayOf({ ...PAIR, trimDelayMs: 4.6, splays: UNEVEN })];
  const places = ACROSS.filter((_, i) => i % 2 === 0);

  it.each([
    ['coherent', 2000, THIRD],
    ['coherent', 16000, 1],
    ['power', 2000, 1],
    ['power', 16000, THIRD],
    ['hybrid', 2000, THIRD],
    ['hybrid', 8000, THIRD],
    ['hybrid', 16000, 1],
  ] as const)('%s, %i Hz, %d octave', (mode, centerHz, octaves) => {
    // The transition stands in the middle of the band, where the share changes most
    expectRight({ arrays, others, centerHz, octaves, mode, transitionHz: centerHz }, places);
  });

  it('hybrid with the transition at the edge of the band, a pair alone with the ground', () => {
    for (const transitionHz of [2500, 6000]) {
      const shape = { centerHz: 4000, octaves: 1, mode: 'hybrid', transitionHz } as const;
      expectRight({ arrays: [arrayOf(PAIR)], groundFactor: 0.9, ...shape }, places);
    }
  });

  const narrow: SourceDspConfig = {
    ...DEFAULT_SOURCE_DSP_CONFIG,
    delayMs: 5,
    eqBands: [
      { id: 'narrow', enabled: true, type: 'peaking', frequencyHz: 8300, gainDb: 12, q: 30 },
    ],
  };
  const withNarrowGroup = (scene: ProjectScene): ProjectScene => ({
    ...scene,
    dspGroups: [
      ...scene.dspGroups,
      { id: 'narrow', name: 'Narrow', color: '#38bdf8', dsp: narrow },
    ],
  });

  it.each([THIRD, 1])('an equaliser of Q 30 on the array, %s octave', (octaves) => {
    const filtered = arrays.map((array) => ({ ...array, dspGroupId: 'narrow' }));
    const scene = sceneOf({ arrays: filtered, others, centerHz: 8000, octaves });
    expectMeanOfTones(withNarrowGroup(scene), flat, places);
  });

  it('an equaliser of Q 30 on the loudspeaker beside the array', () => {
    const scene = withNarrowGroup(
      sceneOf({
        arrays,
        others: others.map((other) => ({ ...other, dspGroupId: 'narrow' })),
        centerHz: 8000,
        octaves: THIRD,
        mode: 'hybrid',
        transitionHz: 8000,
      }),
    );
    expectMeanOfTones(scene, flat, places);
  });

  /** Measured balloons turn the phase off the axis; here by up to 3 rad, and more at high frequencies. */
  it.each([4000, 16000])('phase data off the axis, %i Hz', (centerHz) => {
    const id = 'phased-box';
    const phased = boxSpeaker(
      id,
      0.25,
      createTestSpeaker({
        id,
        frequenciesHz: [20, 1000, 2000, 4000, 8000, 16000, 20000],
        polarAnglesDeg: [0, 30, 60, 90, 180],
        offAxisDb: (_f, polar) => polar / 10,
        offAxisPhaseRad: (f, polar) => (polar / 90) * (f / 8000),
      }),
    );
    const speakers = new Map([...flat, [id, phased]]);
    const phasedArrays = [arrayOf({ ...PAIR, speakerId: id, splays: UNEVEN })];
    for (const octaves of [THIRD, 1]) {
      const scene = sceneOf({ arrays: phasedArrays, others, centerHz, octaves, groundFactor: 0.9 });
      expectMeanOfTones(scene, speakers, places);
    }
  });

  it('a single box with a waveguide as a point source', () => {
    const scene = sceneOf({ arrays: [], others, centerHz: 16000, octaves: 1, groundFactor: 0.9 });
    const box: PointSourceInstance = {
      ...scene.pointSources[0],
      trimGainDb: 0,
      id: 'box',
      speakerId: LARGE.id,
      position: { x: 0, y: 3, z: 4 },
      orientation: { azimuthDeg: -10, tiltDeg: -8, rollDeg: 90 },
      mirrorLeftRight: true,
    };
    const pointSources = [...scene.pointSources, box];
    expectMeanOfTones({ ...scene, pointSources }, flat, places);
  });
});

// --- AC4 ----------------------------------------------------------------------------------------

describe('AC4 · the maps show the levels of the points', () => {
  const others: Emitter[] = [{ id: 'fill', position: { x: 1, y: 1.5, z: 1 }, gainDb: -8 }];
  const planBounds = { xMin: 1, xMax: 33, yMin: -8, yMax: 16 };
  const sectionBounds = { xMin: 1, xMax: 33, zMin: 0, zMax: 8, sliceYM: 2 };

  it.each<[number, number, SummationMode, LevelEvaluationOptions | undefined]>([
    [2000, THIRD, 'coherent', undefined],
    [8000, 1, 'hybrid', undefined],
    [16000, THIRD, 'power', undefined],
    [16000, 1, 'coherent', { maxBandSamples: 4 }],
  ])('%i Hz, %s octave, %s, %o', (centerHz, octaves, mode, options) => {
    const scene: ProjectScene = {
      ...sceneOf({
        arrays: [arrayOf(PAIR)],
        others,
        centerHz,
        octaves,
        groundFactor: 0.9,
        mode,
        transitionHz: centerHz,
      }),
      planBounds,
      sectionBounds,
    };
    // Steps of 4 m and 2 m, whose places are whole numbers: no rounding of the places themselves
    const plan = evaluatePlanGrid(scene, flat, 4, options);
    expect(plan.splDb).toHaveLength(9 * 7);
    expect(evaluatePointLevels(scene, flat, listPlanReceptors(plan), options)).toEqual(plan.splDb);
    const section = evaluateSectionGrid(scene, flat, 2, options);
    expect(section.splDb).toHaveLength(17 * 5);
    expect(evaluatePointLevels(scene, flat, listSectionReceptors(section), options)).toEqual(
      section.splDb,
    );
  });
});

// --- AC5 ----------------------------------------------------------------------------------------

interface FixtureLevels {
  readonly planDb: readonly number[];
  readonly sectionDb: readonly number[];
}

interface FixtureCase {
  readonly scene: string;
  readonly bandSelection: Extract<ProjectScene['bandSelection'], { kind: 'single' }>;
  readonly summation: NonNullable<ProjectScene['summation']>;
  readonly stepM: number;
  readonly sectionStepM: number;
  readonly fine: FixtureLevels;
  readonly coarse: FixtureLevels;
}

/**
 * Written once by the code of commit b4e6d3c, in a worktree of its own: the three demo projects without
 * their microphones, and one by hand (a filter of Q 30, delays, rolled boxes, inverted subwoofers, a
 * section beside the centre). For each, `evaluatePlanGrid` and `evaluateSectionGrid` without a limit and
 * with 8 frequencies, the limit of the coarse map. Every number is the shortest decimal that gives the same
 * 32-bit level. Never regenerate it to make a test pass: a difference means that a map without a
 * waveguide changed, which the spec forbids.
 */
const fixture = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, 'fixtures', 'F30-bands-without-waveguide.json'),
    'utf8',
  ),
) as { readonly scenes: Record<string, ProjectScene>; readonly cases: readonly FixtureCase[] };

const COARSE_BAND_SAMPLES = 8;

function expectFixture(
  { scene: id, bandSelection, summation, stepM, sectionStepM, fine, coarse }: FixtureCase,
  speakers: ReadonlyMap<string, SpeakerDefinition> = builtins,
  patch: Partial<ProjectScene> = {},
): void {
  const scene: ProjectScene = { ...fixture.scenes[id], bandSelection, summation, ...patch };
  for (const [name, levels, maxBandSamples] of [
    ['fine', fine, undefined],
    ['coarse', coarse, COARSE_BAND_SAMPLES],
  ] as const) {
    const options = { maxBandSamples };
    const plan = evaluatePlanGrid(scene, speakers, stepM, options).splDb;
    const section = evaluateSectionGrid(scene, speakers, sectionStepM, options).splDb;
    for (const [view, actual, expected] of [
      ['plan', plan, levels.planDb],
      ['section', section, levels.sectionDb],
    ] as const) {
      expect(actual).toHaveLength(expected.length);
      expected.forEach((level, i) =>
        expect(actual[i], `${name} ${view}, place ${i}`).toBe(Math.fround(level)),
      );
    }
  }
}

describe('AC5 · to the last bit as before without a waveguide', () => {
  const cases = fixture.cases.map((entry) => ({
    ...entry,
    name: `${entry.scene}, ${entry.bandSelection.frequencyHz} Hz, ${entry.bandSelection.bandwidthOctaves?.toFixed(2)} octaves, ${entry.summation.mode}`,
  }));

  it('covers every width with every way to add up', () => {
    const kinds = cases.map(
      ({ bandSelection: b, summation: s }) => `${b.bandwidthOctaves?.toFixed(2)} ${s.mode}`,
    );
    expect(new Set(kinds).size).toBe(9);
    // The coarse map has figures of its own where the band needs more than 8 frequencies
    expect(
      cases.some(({ fine, coarse }) => fine.planDb.some((v, i) => v !== coarse.planDb[i])),
    ).toBe(true);
  });

  it.each(cases)('$name', (entry) => {
    expectFixture(entry);
  });

  /** "Heard": what is muted, empty or has a damaged height counts as no waveguide. */
  const some = fixture.cases.filter((_, i) => i % 5 === 0);

  it('with a line array that is muted, by itself or by its group, or has no box', () => {
    const line = arrayOf({ speakerId: 'builtin-line-8-100', dspGroupId: 'quiet' });
    for (const entry of some) {
      const { dspGroups } = fixture.scenes[entry.scene];
      const quiet = {
        id: 'quiet',
        name: 'Quiet',
        color: '#38bdf8',
        dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, muted: true },
      };
      const own = dspGroups[0].id;
      expectFixture(entry, builtins, { lineArrays: [] });
      expectFixture(entry, builtins, {
        lineArrays: [{ ...line, dspGroupId: own, muted: true }],
      });
      expectFixture(entry, builtins, { lineArrays: [{ ...line, dspGroupId: own, boxes: [] }] });
      expectFixture(entry, builtins, { lineArrays: [line], dspGroups: [...dspGroups, quiet] });
    }
  });

  it('with a damaged height of the waveguide', () => {
    for (const waveguideHeightM of [0, -0.25, 25, Number.NaN, null]) {
      const damaged = new Map(
        [...builtins].map(([id, speaker]) => [
          id,
          { ...speaker, waveguideHeightM } as unknown as SpeakerDefinition,
        ]),
      );
      expectFixture(some[1], damaged);
    }
  });

  it('shows silence for a line array that nobody hears', () => {
    const shape = { centerHz: 8000, octaves: THIRD };
    const silent = evaluatePointLevels(
      sceneOf({ arrays: [arrayOf({ muted: true })], ...shape }),
      flat,
      FLOOR,
    );
    expect(new Set(silent)).toEqual(new Set([-120]));
  });
});

// --- AC6 ----------------------------------------------------------------------------------------

describe('AC6 · the simplest case of seed −948871871', () => {
  // A subwoofer far above its range and a pair of boxes with a waveguide, turned far off the places
  const dsp = DEFAULT_SOURCE_DSP_CONFIG;
  const source = (patch: Partial<PointSourceInstance>): PointSourceInstance => ({
    ...createReferenceScene({ emitters: [], band: singleBand(1000) }).pointSources[0],
    name: 'box',
    invertPolarity: false,
    muted: false,
    trimGainDb: 0,
    mirrorLeftRight: false,
    position: { x: 0, y: 0, z: 0 },
    orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
    ...patch,
  });
  const scene: ProjectScene = {
    ...createReferenceScene({ emitters: [], band: singleBand(19782, 3) }),
    dspGroups: [
      {
        id: 'group-2',
        name: 'group-2',
        color: '#38bdf8',
        dsp: {
          ...dsp,
          eqBands: [
            { id: 'eq-a', enabled: true, type: 'peaking', frequencyHz: 5859, gainDb: 5.5, q: 2.7 },
          ],
        },
      },
      {
        id: 'group-3',
        name: 'group-3',
        color: '#38bdf8',
        dsp: { ...dsp, lowPass: { topology: 'linkwitz-riley-24', frequencyHz: 423 } },
      },
    ],
    pointSources: [
      source({
        id: 'box-1',
        speakerId: 'builtin-sub-18-reflex',
        dspGroupId: 'group-2',
        trimDelayMs: 6.19,
      }),
      source({
        id: 'box-2',
        speakerId: 'builtin-line-8-100',
        dspGroupId: 'group-3',
        position: { x: 0, y: -0.1, z: 1 },
        orientation: { azimuthDeg: -66, tiltDeg: 38, rollDeg: 15 },
        mirrorLeftRight: true,
        trimDelayMs: 9.33,
      }),
    ],
  };
  const places: Vec3[] = [
    { x: 0, y: -0.9, z: 2.2 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 1.3 },
    { x: 0, y: 0, z: 0.1 },
  ];

  it('is never louder than all sources in phase', () => {
    const alone = scene.pointSources.map((one) =>
      evaluatePointLevels({ ...scene, pointSources: [one] }, builtins, places),
    );
    evaluatePointLevels(scene, builtins, places).forEach((level, i) => {
      const loudest = alone.reduce((sum, levels) => sum + 10 ** (levels[i] / 20), 1e-9);
      // 0.2 dB, as in the law of `random-scenes.test.ts` that found it
      expect(level, `place ${i}`).toBeLessThanOrEqual(20 * Math.log10(loudest) + 0.2);
    });
  });

  it('has the mean level of its tones', () => {
    const expected = meanOfTonesDb(scene, builtins, places, FREQUENCIES);
    const gap = compareLevels(expected, evaluatePointLevels(scene, builtins, places), places, 40);
    expect(gap.compared).toBe(places.length);
    // The spec sets its 0.1 dB for 1/3 and 1 octave; for these 3 octaves, the allowance of the law
    expect(gap.worstDb, gap.report).toBeLessThanOrEqual(0.2);
  });
});
