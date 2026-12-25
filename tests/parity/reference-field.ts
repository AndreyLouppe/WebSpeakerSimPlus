// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Brute-force sound field for the reference tests of F01 and F02, in plain double precision.
 *
 * A test describes its loudspeakers once, as a list of emitters. `createReferenceScene` turns the
 * list into a project for the solver under test; `computeReferenceLevelsDb` adds up the same list
 * ray by ray and frequency by frequency, without calling `src/physics`. Only the speed of sound and
 * the air absorption are shared: they are inputs of the comparison. `reference-field.test.ts` checks
 * this file against known answers.
 */

import {
  DEFAULT_ATMOSPHERE,
  computeAirAbsorptionDbPerMeter,
  computeSpeedOfSoundMpS,
} from 'stagebus/acoustics';
import { DEFAULT_SOURCE_DSP_CONFIG, type ComplexSample } from 'stagebus/dsp';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type {
  AnalysisBandSelection,
  PointSourceInstance,
  ProjectScene,
  SectionBounds2D,
  ViewportBounds2D,
} from '../../src/model/project-types.js';
import type { Vec3 } from '../../src/physics/transform3d.js';

/** Level of a flat emitter on its axis at 1 m, before air absorption. */
export const REFERENCE_DRIVE_DB = 100;
/** Nominal level offset of the scenes, so that a solver that forgets it is 6 dB off. */
const DRIVE_OFFSET_DB = -6;
/** Shortest distance the solver uses: closer receptors count as 0.25 m away. */
const MIN_DISTANCE_M = 0.25;
/** Frequencies of a dense integral. 24 000 change no level by more than 0.01 dB (see the test). */
export const REFERENCE_FREQUENCY_COUNT = 6000;
export const SPEED_OF_SOUND_MPS = computeSpeedOfSoundMpS(DEFAULT_ATMOSPHERE);

export const FLAT_SPEAKER_ID = 'ref-flat-omni';
export const REFERENCE_GROUP_ID = 'ref-group';
/** Ear height of every plan map of the reference scenes. */
export const LISTENER_HEIGHT_M = 1.5;

/**
 * 143 receptors (11 × 13) in front of two loudspeakers near the origin. For sources 10 m apart the
 * path differences fill 0.5 to 9.9 m without a gap wider than 0.4 m, so that a band computed with too
 * few frequencies is wrong at one receptor at least (see the test).
 */
export const STANDARD_PLAN: ViewportBounds2D = { xMin: -4, xMax: 21, yMin: -1, yMax: 29 };
export const STANDARD_STEP_M = 2.5;

/** One loudspeaker box aimed along +X. */
export interface Emitter {
  readonly id: string;
  readonly position: Vec3;
  readonly gainDb?: number;
  readonly delayMs?: number;
  readonly invertPolarity?: boolean;
  /** Emitters with the same source ID always add with their phase (F02). Default: `id`. */
  readonly sourceId?: string;
  /** Loudspeaker and DSP group in the scene. Default: flat, and a group without processing. */
  readonly speakerId?: string;
  readonly dspGroupId?: string;
  /** What this loudspeaker and this group do to the sound, for the reference. Default: nothing. */
  readonly response?: (frequencyHz: number, polarDeg: number, meridianDeg: number) => ComplexSample;
}

/** Shape of a synthetic loudspeaker; every function defaults to 0, which is flat and omnidirectional. */
export interface TestSpeakerShape {
  readonly id: string;
  readonly frequenciesHz?: readonly number[];
  readonly polarAnglesDeg?: readonly number[];
  /** Several meridians make a balloon without symmetry, one makes it axial. */
  readonly meridianAnglesDeg?: readonly number[];
  readonly onAxisDb?: (frequencyHz: number) => number;
  readonly offAxisDb?: (frequencyHz: number, polarDeg: number, meridianDeg: number) => number;
  readonly offAxisPhaseRad?: (frequencyHz: number, polarDeg: number, meridianDeg: number) => number;
}

export function createTestSpeaker(shape: TestSpeakerShape): SpeakerDefinition {
  const frequencies = shape.frequenciesHz ?? [20, 20000];
  const polars = shape.polarAnglesDeg ?? [0, 180];
  const meridians = shape.meridianAnglesDeg ?? [0];
  const tabulate = (fn: (f: number, p: number, m: number) => number): Float32Array =>
    Float32Array.from(
      frequencies.flatMap((f) => meridians.flatMap((m) => polars.map((p) => fn(f, p, m)))),
    );
  return {
    id: shape.id,
    name: shape.id,
    manufacturer: 'Reference tests',
    category: 'point-source',
    origin: 'spec-builder',
    dimensionsMeters: { width: 0.3, height: 0.5, depth: 0.3 },
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    nominalDispersionDeg: { horizontal: 360, vertical: 360 },
    passbandHz: { low3dB: 20, high3dB: 20000 },
    sensitivity1W1mDbSpl: 90,
    maxContinuousSpl1mDb: REFERENCE_DRIVE_DB - DRIVE_OFFSET_DB,
    balloon: {
      frequenciesHz: Float32Array.from(frequencies),
      symmetry: meridians.length > 1 ? 'none' : 'axial',
      polarAnglesDeg: Float32Array.from(polars),
      meridianAnglesDeg: Float32Array.from(meridians),
      onAxisMagDb: Float32Array.from(frequencies, (f) => shape.onAxisDb?.(f) ?? 0),
      onAxisPhaseRad: new Float32Array(frequencies.length),
      attenuationDb: tabulate((f, p, m) => shape.offAxisDb?.(f, p, m) ?? 0),
      offAxisPhaseRad: shape.offAxisPhaseRad ? tabulate(shape.offAxisPhaseRad) : undefined,
    },
  };
}

export function createSpeakerMap(
  ...speakers: readonly SpeakerDefinition[]
): Map<string, SpeakerDefinition> {
  const all = [createTestSpeaker({ id: FLAT_SPEAKER_ID }), ...speakers];
  return new Map(all.map((s) => [s.id, s]));
}

export function singleBand(frequencyHz: number, bandwidthOctaves?: number): AnalysisBandSelection {
  return bandwidthOctaves === undefined
    ? { kind: 'single', frequencyHz }
    : { kind: 'single', frequencyHz, bandwidthOctaves };
}

export function createPointSource(emitter: Emitter): PointSourceInstance {
  return {
    id: emitter.id,
    name: emitter.id,
    speakerId: emitter.speakerId ?? FLAT_SPEAKER_ID,
    dspGroupId: emitter.dspGroupId ?? REFERENCE_GROUP_ID,
    position: emitter.position,
    orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
    mirrorLeftRight: false,
    trimGainDb: emitter.gainDb ?? 0,
    trimDelayMs: emitter.delayMs ?? 0,
    invertPolarity: emitter.invertPolarity ?? false,
    muted: false,
  };
}

export interface ReferenceSceneSetup {
  readonly emitters: readonly Emitter[];
  readonly band: AnalysisBandSelection;
  readonly plan?: ViewportBounds2D;
  readonly section?: SectionBounds2D;
  /** Pressure reflection factor of the ground at z = 0. Default: no ground. */
  readonly groundFactor?: number;
}

export function createReferenceScene(setup: ReferenceSceneSetup): ProjectScene {
  const plan = setup.plan ?? STANDARD_PLAN;
  return {
    id: 'ref-scene',
    name: 'Reference scene',
    driveOffsetDb: DRIVE_OFFSET_DB,
    atmosphere: { ...DEFAULT_ATMOSPHERE },
    reflectors: setup.groundFactor
      ? [
          {
            id: 'ground-plane',
            normal: { x: 0, y: 0, z: 1 },
            offset: 0,
            reflectionFactor: setup.groundFactor,
            enabled: true,
          },
        ]
      : [],
    bandSelection: setup.band,
    planBounds: plan,
    sectionBounds: setup.section ?? {
      xMin: plan.xMin,
      xMax: plan.xMax,
      zMin: 0,
      zMax: 10,
      sliceYM: 0,
    },
    defaultListenerHeightM: LISTENER_HEIGHT_M,
    surfaces: [],
    dspGroups: [
      {
        id: REFERENCE_GROUP_ID,
        name: 'Reference group',
        color: '#38bdf8',
        dsp: DEFAULT_SOURCE_DSP_CONFIG,
      },
    ],
    pointSources: setup.emitters.map(createPointSource),
    subArrays: [],
    virtualMics: [],
  };
}

interface GridLayout {
  readonly cols: number;
  readonly rows: number;
}

/** World positions of the cells of a plan map, in the documented order of `splDb`. */
export function listPlanReceptors(
  grid: GridLayout & { readonly bounds: ViewportBounds2D },
  z: number = LISTENER_HEIGHT_M,
): Vec3[] {
  const { xMin, xMax, yMin, yMax } = grid.bounds;
  return listCells(grid, (u, v) => ({
    x: xMin + u * (xMax - xMin),
    y: yMin + v * (yMax - yMin),
    z,
  }));
}

/** World positions of the cells of a section map, in the documented order of `splDb`. */
export function listSectionReceptors(
  grid: GridLayout & { readonly bounds: SectionBounds2D },
): Vec3[] {
  const { xMin, xMax, zMin, zMax, sliceYM } = grid.bounds;
  return listCells(grid, (u, v) => ({
    x: xMin + u * (xMax - xMin),
    y: sliceYM,
    z: zMin + v * (zMax - zMin),
  }));
}

function listCells({ cols, rows }: GridLayout, place: (u: number, v: number) => Vec3): Vec3[] {
  return Array.from({ length: rows * cols }, (_, i) =>
    place((i % cols) / (cols - 1), Math.floor(i / cols) / (rows - 1)),
  );
}

/** Frequencies of a stimulus with their share of its energy. */
export interface ReferenceStimulus {
  readonly frequenciesHz: Float64Array;
  /** Sums to 1: the maps show the mean energy, as if all the power went into the band. */
  readonly weights: Float64Array;
  readonly airLossDbPerM: Float64Array;
}

export function createStimulus(
  frequenciesHz: readonly number[],
  weights: readonly number[],
): ReferenceStimulus {
  return {
    frequenciesHz: Float64Array.from(frequenciesHz),
    weights: Float64Array.from(weights),
    airLossDbPerM: Float64Array.from(frequenciesHz, (f) =>
      computeAirAbsorptionDbPerMeter(f, DEFAULT_ATMOSPHERE),
    ),
  };
}

/**
 * Band with equal energy per octave, cut at 20 Hz and at 20 kHz where the loudspeaker data end:
 * midpoint rule on `count` cells of equal logarithmic width, each weighted by the logarithm of the
 * ratio of its edges. The mean is taken over what is left of the band. Zero octaves is a pure tone.
 */
export function createBandStimulus(
  centerHz: number,
  octaves: number,
  count: number = REFERENCE_FREQUENCY_COUNT,
): ReferenceStimulus {
  if (octaves === 0) return createStimulus([centerHz], [1]);
  const lowHz = Math.max(20, centerHz / 2 ** (octaves / 2));
  const highHz = Math.min(20000, centerHz * 2 ** (octaves / 2));
  const edge = (i: number): number => lowHz * (highHz / lowHz) ** (i / count);
  const cells = Array.from({ length: count }, (_, i) => i);
  return createStimulus(
    cells.map((i) => edge(i + 0.5)),
    cells.map((i) => Math.log(edge(i + 1) / edge(i)) / Math.log(highHz / lowHz)),
  );
}

export interface ReferenceOptions {
  readonly groundFactor?: number;
  /** Share of the energy computed with phase between sources (F02). Default: 1, all of it. */
  readonly coherentShare?: (frequencyHz: number) => number;
}

interface Ray {
  readonly distanceM: number;
  /** Time of flight plus electronic delay. */
  readonly arrivalS: number;
  /** Signed pressure at the receptor relative to 1 m on axis, without air loss. */
  readonly amplitude: number;
  readonly polarDeg: number;
  readonly meridianDeg: number;
  readonly response: Emitter['response'];
}

/** Direct ray, or the ray reflected by the ground, which reaches the receptor from below. */
function castRay(emitter: Emitter, receptor: Vec3, groundFactor?: number): Ray {
  const dx = receptor.x - emitter.position.x;
  const dy = receptor.y - emitter.position.y;
  // The reflected ray leaves the loudspeaker downwards and travels the sum of both heights.
  const dz =
    groundFactor === undefined
      ? receptor.z - emitter.position.z
      : -(receptor.z + emitter.position.z);
  const trueDistance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const distanceM = Math.max(MIN_DISTANCE_M, trueDistance);
  const sign = emitter.invertPolarity ? -1 : 1;
  const degrees = 180 / Math.PI;
  return {
    distanceM,
    arrivalS: distanceM / SPEED_OF_SOUND_MPS + (emitter.delayMs ?? 0) / 1000,
    amplitude: (sign * (groundFactor ?? 1) * 10 ** ((emitter.gainDb ?? 0) / 20)) / distanceM,
    polarDeg: trueDistance > 0 ? Math.acos(dx / trueDistance) * degrees : 0,
    meridianDeg: (Math.atan2(dz, dy) * degrees + 360) % 360,
    response: emitter.response,
  };
}

/** Mean energy at a receptor: `w · |Σ P|² + (1 − w) · Σ |P|²`, relative to 1 m on axis. */
function computeEnergy(
  sources: readonly (readonly Ray[])[],
  stimulus: ReferenceStimulus,
  coherentShare: (frequencyHz: number) => number,
): number {
  let energy = 0;
  for (let k = 0; k < stimulus.frequenciesHz.length; k++) {
    const frequencyHz = stimulus.frequenciesHz[k];
    const omega = 2 * Math.PI * frequencyHz;
    const lossPerM = (stimulus.airLossDbPerM[k] * Math.LN10) / 20;
    let totalRe = 0;
    let totalIm = 0;
    let separate = 0;
    for (const rays of sources) {
      let re = 0;
      let im = 0;
      for (const ray of rays) {
        const magnitude = ray.amplitude * Math.exp(-lossPerM * ray.distanceM);
        const cos = magnitude * Math.cos(omega * ray.arrivalS);
        const sin = -magnitude * Math.sin(omega * ray.arrivalS);
        const h = ray.response?.(frequencyHz, ray.polarDeg, ray.meridianDeg);
        re += h ? h.re * cos - h.im * sin : cos;
        im += h ? h.re * sin + h.im * cos : sin;
      }
      totalRe += re;
      totalIm += im;
      separate += re * re + im * im;
    }
    const share = coherentShare(frequencyHz);
    const together = totalRe * totalRe + totalIm * totalIm;
    energy += stimulus.weights[k] * (share * together + (1 - share) * separate);
  }
  return energy;
}

/** Reference level in dB SPL at every receptor (−Infinity where everything cancels). */
export function computeReferenceLevelsDb(
  emitters: readonly Emitter[],
  receptors: readonly Vec3[],
  stimulus: ReferenceStimulus,
  options: ReferenceOptions = {},
): number[] {
  const bySource = new Map<string, Emitter[]>();
  for (const emitter of emitters) {
    const sourceId = emitter.sourceId ?? emitter.id;
    bySource.set(sourceId, [...(bySource.get(sourceId) ?? []), emitter]);
  }
  const groups = [...bySource.values()];
  return receptors.map((receptor) => {
    const rays = groups.map((group) =>
      group.flatMap((emitter) =>
        options.groundFactor
          ? [castRay(emitter, receptor), castRay(emitter, receptor, options.groundFactor)]
          : [castRay(emitter, receptor)],
      ),
    );
    const energy = computeEnergy(rays, stimulus, options.coherentShare ?? (() => 1));
    return REFERENCE_DRIVE_DB + 10 * Math.log10(energy);
  });
}

/** How far a map is from the reference. */
export interface LevelComparison {
  /** Receptors taken into account. */
  readonly compared: number;
  readonly worstDb: number;
  /** Mean of the signed gaps, actual minus expected. */
  readonly meanDb: number;
  /** Text for a failed assertion: where the worst gap is, and both levels. */
  readonly report: string;
  readonly percentWithin: (limitDb: number) => number;
}

/** Compares the receptors whose reference is at most `windowDb` below the loudest receptor. */
export function compareLevels(
  expectedDb: readonly number[],
  actualDb: ArrayLike<number>,
  receptors: readonly Vec3[],
  windowDb: number = Number.POSITIVE_INFINITY,
): LevelComparison {
  if (expectedDb.length !== actualDb.length || expectedDb.length !== receptors.length) {
    throw new Error(`${actualDb.length} levels for ${receptors.length} receptors`);
  }
  // Without this, a broken reference would compare nothing and pass.
  if (expectedDb.some(Number.isNaN)) throw new Error('The reference is not a number');
  const loudest = expectedDb.reduce((a, b) => Math.max(a, b), Number.NEGATIVE_INFINITY);
  const kept = expectedDb.flatMap((level, i) => (level >= loudest - windowDb ? [i] : []));
  // A level that is not a number is infinitely wrong; a plain subtraction would hide it.
  const signed = kept.map((i) =>
    Number.isFinite(actualDb[i]) ? actualDb[i] - expectedDb[i] : Number.POSITIVE_INFINITY,
  );
  const gaps = signed.map(Math.abs);
  const worstDb = gaps.reduce((a, b) => Math.max(a, b), 0);
  const worst = kept[gaps.indexOf(worstDb)];
  const { x, y, z } = receptors[worst] ?? { x: NaN, y: NaN, z: NaN };
  const percentWithin = (limitDb: number): number =>
    (100 * gaps.filter((gap) => gap <= limitDb).length) / Math.max(1, gaps.length);
  return {
    compared: kept.length,
    worstDb,
    meanDb: signed.reduce((a, b) => a + b, 0) / Math.max(1, signed.length),
    report:
      `${gaps.length} receptors, ${percentWithin(0.5).toFixed(1)} % within 0.5 dB; worst at ` +
      `(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}): expected ` +
      `${expectedDb[worst]?.toFixed(2)} dB, got ${actualDb[worst]?.toFixed(2)} dB`,
    percentWithin,
  };
}

/** Returns a part of a feature, or fails with its name while it is not built. */
export function requirePart<T>(part: T | null | undefined, name: string): T {
  if (part === null || part === undefined) throw new Error(`Not built yet: ${name}`);
  return part;
}
