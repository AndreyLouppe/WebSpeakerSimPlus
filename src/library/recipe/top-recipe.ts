// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Recipe of a top: a box with several ways, each with its level curve, its coverage, its place in
 * the front and its part of the crossover, as data sheets and a plan give them.
 *
 * Proof of concept. Data sheets print no phase: each way gets the one that its curve implies
 * (minimum phase), and ways without a stated delay are lined up at their crossovers, as a careful
 * user would do.
 */

import { ISO_THIRD_OCTAVE_BANDS_HZ } from 'stagebus/acoustics';
import {
  type ComplexSample,
  type CrossoverTopology,
  designBiquad,
  designCrossoverSections,
  DSP_REFERENCE_SAMPLE_RATE_HZ,
  evaluateBiquadCascade,
} from 'stagebus/dsp';
import { slugify } from 'stagebus/utils';
import type { DirectivityBalloon } from '../../physics/directivity-balloon.js';
import type { SpeakerDefinition } from '../speaker-schema.js';
import { type BoxNetwork, solveBox } from './box-model.js';
import { RECIPE_FORMAT, type RecipeBox, type RecipeDriver, toBoxNetwork } from './recipe.js';

const SOUND_SPEED = 343;
const TEST_VOLTS = 2.83;

/** Level in dB SPL at 1 m for 2.83 V, by frequency in Hz. */
export type RecipeCurve = readonly (readonly [number, number])[];

/**
 * Where a way sends its sound. In order of trust: angles by frequency from a data sheet, nominal
 * angles with the size of the mouth, the size of the mouth alone.
 */
export interface RecipeCoverage {
  /** Frequency, then full horizontal and vertical angle between the -6 dB points. */
  readonly anglesDeg?: readonly (readonly [number, number, number])[];
  readonly nominalDeg?: readonly [number, number];
  /** Width and height of the opening. */
  readonly mouthCm?: readonly [number, number];
}

/** One side of a crossover. */
export interface RecipeFilter {
  readonly hz: number;
  readonly type: CrossoverTopology;
}

/** One band of an equaliser. */
export interface RecipeEq {
  readonly hz: number;
  readonly q: number;
  readonly db: number;
}

/** One way of a top. */
export interface RecipeWay {
  readonly name: string;
  readonly parts: string;
  readonly source?: string;
  readonly ohm: number;
  readonly powerW: number;
  /** Middle of the opening above the bottom of the box, and to the left of its middle. */
  readonly heightCm: number;
  readonly leftCm?: number;
  /** How far behind the front the sound starts: the driver at the end of its horn. */
  readonly depthCm?: number;
  /** Curve from a data sheet, or the driver and box to calculate it from. */
  readonly curve?: RecipeCurve;
  readonly driver?: RecipeDriver;
  readonly box?: RecipeBox;
  /** `wall`: the curve holds for a large wall around the opening. Low down, a real box gives less. */
  readonly measuredIn?: 'wall' | 'free';
  readonly coverage: RecipeCoverage;
  readonly highpass?: RecipeFilter;
  readonly lowpass?: RecipeFilter;
  readonly eq?: readonly RecipeEq[];
  /** Processor settings. Without them, levels are matched and delays lined up. */
  readonly gainDb?: number;
  readonly delayMs?: number;
  readonly invert?: boolean;
}

/** Recipe of a top. */
export interface TopRecipe {
  readonly format: typeof RECIPE_FORMAT;
  readonly name: string;
  readonly manufacturer?: string;
  readonly links?: readonly string[];
  readonly sizeCm: { readonly width: number; readonly height: number; readonly depth: number };
  /** From the lowest to the highest. */
  readonly ways: readonly RecipeWay[];
  readonly assumed?: readonly string[];
}

/** One way as the sum takes it: complex sound on its axis, coverage and place. */
export interface WaySound {
  readonly name: string;
  /** Sound on its axis behind the crossover, by frequency of the grid. */
  readonly onAxis: readonly ComplexSample[];
  /** Half angles to the -6 dB points by frequency of the grid: to the side, up or down. */
  readonly halfAnglesDeg: readonly (readonly [number, number])[];
  /** Forward, left and up from the common reference, m. */
  readonly place: { readonly x: number; readonly y: number; readonly z: number };
}

/** Frequencies of the result: third octaves, and three more where horns end. */
export const TOP_GRID_HZ: readonly number[] = [
  ...ISO_THIRD_OCTAVE_BANDS_HZ,
  11200,
  14125,
  17783,
].sort((a, b) => a - b);

const multiply = (a: ComplexSample, b: ComplexSample): ComplexSample => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
const polar = (db: number, rad: number): ComplexSample => {
  const mag = 10 ** (db / 20);
  return { re: mag * Math.cos(rad), im: mag * Math.sin(rad) };
};
const toDb = ({ re, im }: ComplexSample): number => 20 * Math.log10(Math.hypot(re, im) || 1e-9);
const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));
const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

/** Reads a curve between its points, evenly by octave, and goes on at its last slopes outside. */
export function readCurve(curve: RecipeCurve, frequencyHz: number): number {
  const n = curve.length;
  if (n === 1) return curve[0][1];
  const slope = (i: number): number =>
    (curve[i + 1][1] - curve[i][1]) / Math.log2(curve[i + 1][0] / curve[i][0]);
  if (frequencyHz <= curve[0][0]) {
    return curve[0][1] - clamp(slope(0), 0, 24) * Math.log2(curve[0][0] / frequencyHz);
  }
  if (frequencyHz >= curve[n - 1][0]) {
    const last = clamp(slope(n - 2), -24, 0);
    return curve[n - 1][1] + last * Math.log2(frequencyHz / curve[n - 1][0]);
  }
  const i = curve.findIndex(([hz], k) => k < n - 1 && frequencyHz <= curve[k + 1][0] && hz > 0);
  return curve[i][1] + slope(i) * Math.log2(frequencyHz / curve[i][0]);
}

/** Steps per octave, and octaves to each side, for the phase that a level curve implies. */
const PHASE_STEPS = 24;
const PHASE_OCTAVES = 9;

/** Phase that a level curve implies when nothing but the curve shapes the sound (Bode's relation). */
export function minimumPhaseRad(levelDb: (hz: number) => number, frequencyHz: number): number {
  const step = Math.LN2 / PHASE_STEPS;
  let sum = 0;
  // Slopes left and right of the frequency, each weighted by ln coth |u / 2|
  for (let i = 0; i < PHASE_STEPS * PHASE_OCTAVES; i++) {
    const near = i * step;
    // Within the first step the weight has a peak without end, but a finite area
    const weight =
      i === 0
        ? step * (1 + Math.log(2 / step))
        : step * Math.log(1 / Math.tanh((near + step / 2) / 2));
    const up = levelDb(frequencyHz * Math.exp(near + step)) - levelDb(frequencyHz * Math.exp(near));
    const down =
      levelDb(frequencyHz * Math.exp(-near)) - levelDb(frequencyHz * Math.exp(-near - step));
    sum += (weight * (up + down)) / step;
  }
  return (sum * Math.LN10) / 20 / Math.PI;
}

/** Multiples of the half angle that the columns of the table stand for. */
const SHAPE_STEPS = [1, 1.5, 2, 2.5, 3, 3.5, 4];
/**
 * How a top fades beyond its coverage: level by multiple of the half angle, median of 67 measured
 * tops of many makers. One row per octave from 125 Hz to 16 kHz. Low down the sound goes round the
 * box, and the level stops falling.
 */
const SHAPE_DB = [
  [-6, -8, -8, -8, -8, -8, -8],
  [-6, -9.5, -9.5, -10, -10, -10, -10],
  [-6, -10.2, -12.3, -13.5, -13.8, -14.2, -14.5],
  [-6, -10.8, -15.3, -17.8, -19.5, -21.5, -23],
  [-6, -11, -15.1, -18.3, -21.6, -23, -25],
  [-6, -11.9, -17.2, -21.5, -24.1, -26, -28.2],
  [-6, -11.7, -18.8, -22.1, -27.1, -29.7, -31.9],
  [-6, -12.6, -19.1, -22.6, -26.9, -31.7, -34.5],
];

const readRow = (row: readonly number[], r: number): number => {
  const at = clamp((r - 1) / 0.5, 0, SHAPE_STEPS.length - 1);
  const i = Math.min(SHAPE_STEPS.length - 2, Math.floor(at));
  return row[i] + (row[i + 1] - row[i]) * (at - i);
};

/** Level in a direction against the axis, from the half angles of that frequency. */
export function coverageDb(
  [halfH, halfV]: readonly [number, number],
  frequencyHz: number,
  meridianDeg: number,
  polarDeg: number,
): number {
  const turn = (meridianDeg * Math.PI) / 180;
  const r = polarDeg * Math.hypot(Math.cos(turn) / halfH, Math.sin(turn) / halfV);
  if (r <= 1) return -6 * r ** 1.85;
  const octave = clamp(Math.log2(frequencyHz / 125), 0, SHAPE_DB.length - 1);
  const i = Math.min(SHAPE_DB.length - 2, Math.floor(octave));
  const low = readRow(SHAPE_DB[i], r);
  return low + (readRow(SHAPE_DB[i + 1], r) - low) * (octave - i);
}

/** Half angle of a box that is known by its size only: fits 67 measured tops to a quarter. */
const sizeHalfAngleDeg = (sizeM: number, hz: number): number =>
  Math.min(600, 49 * ((hz * sizeM) / SOUND_SPEED) ** -0.7);
/** Half angle that a horn mouth can hold together at most (Keele's rule). */
const mouthHalfAngleDeg = (mouthM: number, hz: number): number => 12700 / (hz * mouthM);

/** Half angles of a way at one frequency. */
export function readHalfAngles(
  coverage: RecipeCoverage,
  hz: number,
  boxCm: { readonly width: number; readonly height: number },
): readonly [number, number] {
  const { anglesDeg = [], nominalDeg, mouthCm } = coverage;
  const pick = (column: 1 | 2): number | null => {
    // 360 on a sheet means that the level never falls by 6 dB: then the size says more
    const known = anglesDeg.filter((row) => row[column] > 0 && row[column] < 360);
    if (known.length === 0) return null;
    const [first] = known;
    const last = known[known.length - 1];
    // Below the published range the mouth loses hold: the angle grows as the wavelength does
    if (hz <= first[0]) return Math.min(600, (first[column] / 2) * (first[0] / hz));
    if (hz >= last[0]) return last[column] / 2;
    const i = known.findIndex((_, k) => hz <= known[k + 1][0]);
    const t = Math.log(hz / known[i][0]) / Math.log(known[i + 1][0] / known[i][0]);
    return (known[i][column] / 2) * (known[i + 1][column] / known[i][column]) ** t;
  };
  const size = mouthCm ?? [boxCm.width * 0.75, boxCm.height * 0.5];
  const bySize = (column: 1 | 2): number => {
    const openingM = size[column - 1] / 100;
    if (nominalDeg) return clamp(mouthHalfAngleDeg(openingM, hz), nominalDeg[column - 1] / 2, 600);
    // The measured boxes behind the rule are about 1.3 times as wide as their cones
    const frontM = (column === 1 ? boxCm.width : boxCm.height) / 100;
    return sizeHalfAngleDeg(Math.min(frontM, openingM * 1.3), hz);
  };
  return [pick(1) ?? bySize(1), pick(2) ?? bySize(2)];
}

/** What the processor does to one way, without its gain and delay. */
function filterOf({ highpass, lowpass, eq = [] }: RecipeWay): (hz: number) => ComplexSample {
  const side = (kind: 'highpass' | 'lowpass', filter: RecipeFilter | undefined) =>
    filter
      ? designCrossoverSections(
          kind,
          { topology: filter.type, frequencyHz: filter.hz },
          DSP_REFERENCE_SAMPLE_RATE_HZ,
        )
      : [];
  const sections = [
    ...side('highpass', highpass),
    ...side('lowpass', lowpass),
    ...eq.map(({ hz, q, db }) => designBiquad('peaking', hz, q, db, DSP_REFERENCE_SAMPLE_RATE_HZ)),
  ];
  return (hz) => evaluateBiquadCascade(sections, hz, DSP_REFERENCE_SAMPLE_RATE_HZ);
}

/**
 * Step of a real box against a large wall: low down the sound spreads all round, 6 dB less on the
 * axis; where the front is wide against the wavelength, nothing is lost.
 */
function boxStep(widthCm: number, hz: number): ComplexSample {
  const middle = 115 / (widthCm / 100);
  const a = (hz * Math.SQRT2) / middle;
  const b = hz / (Math.SQRT2 * middle);
  // (1 + ja) / (1 + jb), halved: 0.5 low down, 1 high up
  const d = 2 * (1 + b * b);
  return { re: (1 + a * b) / d, im: (a - b) / d };
}

/**
 * Delay in seconds against the neighbour, and polarity, that bring one way in step with it at their
 * crossover. Half an octave to each side counts, which tells the right cycle from the next.
 */
export function lineUp(
  way: (hz: number) => ComplexSample,
  neighbour: (hz: number) => ComplexSample,
  crossoverHz: number,
): { readonly delaySec: number; readonly invert: boolean } {
  const probes = Array.from({ length: 13 }, (_, i) => crossoverHz * 2 ** ((i - 6) / 12));
  const pairs = probes.map((hz) => ({ hz, a: way(hz), b: neighbour(hz) }));
  let best = { score: -Infinity, delaySec: 0, invert: false };
  for (let i = -200; i <= 200; i++) {
    const delaySec = i / 100 / crossoverHz;
    for (const invert of [false, true]) {
      const together = pairs.reduce((sum, { hz, a, b }) => {
        const turned = multiply(a, polar(0, -2 * Math.PI * hz * delaySec));
        const sign = invert ? -1 : 1;
        return sum + sign * (turned.re * b.re + turned.im * b.im);
      }, 0);
      const full = pairs.reduce(
        (sum, { a, b }) => sum + Math.hypot(a.re, a.im) * Math.hypot(b.re, b.im),
        0,
      );
      // Of delays that are nearly as good, the shortest, and rather without a turned polarity
      const score = together / full - 0.05 * Math.abs(i / 100) - (invert ? 0.02 : 0);
      if (score > best.score) best = { score, delaySec, invert };
    }
  }
  return best;
}

/** Sum of the ways in every direction, as a pattern with its level on the axis. */
export function joinWays(
  ways: readonly WaySound[],
  gridHz: readonly number[] = TOP_GRID_HZ,
): { readonly balloon: DirectivityBalloon; readonly onAxisDb: readonly number[] } {
  const F = gridHz.length;
  const M = 36;
  const P = 37;
  const attenuationDb = new Float32Array(F * M * P);
  const offAxisPhaseRad = new Float32Array(F * M * P);
  const onAxisPhaseRad = new Float32Array(F);
  const onAxisDb: number[] = [];
  for (let k = 0; k < F; k++) {
    const wave = (2 * Math.PI * gridHz[k]) / SOUND_SPEED;
    const sumAt = (meridianDeg: number, polarDeg: number): ComplexSample => {
      const b = (polarDeg * Math.PI) / 180;
      const g = (meridianDeg * Math.PI) / 180;
      let re = 0;
      let im = 0;
      for (const { onAxis, halfAnglesDeg, place } of ways) {
        const ahead =
          place.x * Math.cos(b) +
          place.y * Math.sin(b) * Math.cos(g) +
          place.z * Math.sin(b) * Math.sin(g);
        const part = multiply(
          onAxis[k],
          polar(coverageDb(halfAnglesDeg[k], gridHz[k], meridianDeg, polarDeg), wave * ahead),
        );
        re += part.re;
        im += part.im;
      }
      return { re, im };
    };
    const front = sumAt(0, 0);
    onAxisDb.push(toDb(front));
    onAxisPhaseRad[k] = Math.round(Math.atan2(front.im, front.re) * 1000) / 1000;
    for (let m = 0; m < M; m++) {
      for (let p = 1; p < P; p++) {
        const there = sumAt(m * 10, p * 5);
        const at = (k * M + m) * P + p;
        attenuationDb[at] = Math.round((toDb(there) - onAxisDb[k]) * 100) / 100;
        const turn = Math.atan2(there.im, there.re) - onAxisPhaseRad[k];
        offAxisPhaseRad[at] =
          Math.round((turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))) * 1000) / 1000;
      }
    }
  }
  return {
    onAxisDb,
    balloon: {
      frequenciesHz: Float32Array.from(gridHz),
      symmetry: 'none',
      polarAnglesDeg: Float32Array.from({ length: P }, (_, p) => p * 5),
      meridianAnglesDeg: Float32Array.from({ length: M }, (_, m) => m * 10),
      onAxisMagDb: Float32Array.from(onAxisDb),
      onAxisPhaseRad,
      attenuationDb,
      offAxisPhaseRad,
    },
  };
}

/** Figures behind a top, for its report. */
export interface TopResult {
  readonly speaker: SpeakerDefinition;
  /** At 2.83 V and 1 m, free from walls and ground. */
  readonly onAxisDb: readonly number[];
  readonly gridHz: readonly number[];
  readonly bandLevelDb: number;
  readonly ways: readonly {
    readonly name: string;
    readonly gainDb: number;
    readonly delayMs: number;
    readonly invert: boolean;
    /** Highest input voltage with pink noise before this way reaches its power, or its travel. */
    readonly limitV: number;
    readonly limitedBy: 'power' | 'travel';
    readonly onAxisDb: readonly number[];
  }[];
}

/** Decibels by which a filter lowers pink noise from 20 Hz to 20 kHz. */
function noiseLossDb(gain: (hz: number) => ComplexSample): number {
  const count = 240;
  let power = 0;
  for (let i = 0; i < count; i++) {
    const { re, im } = gain(20 * 1000 ** ((i + 0.5) / count));
    power += re * re + im * im;
  }
  return -10 * Math.log10(Math.max(1e-6, power / count));
}

/** Driver and box of a way that is calculated. */
function toWayNetwork({ name, driver, box }: RecipeWay): BoxNetwork {
  if (!driver || !box) throw new Error(`The way "${name}" has neither a curve nor a box.`);
  return toBoxNetwork({ driver, box });
}

/**
 * Highest input voltage with pink noise at which the cone keeps within its travel, null for a way
 * whose cone is not calculated. The peaks of the noise count twice its effective value.
 */
function travelLimitV(
  way: RecipeWay,
  gain: (hz: number) => ComplexSample,
  lowestHz: number,
): number | null {
  if (way.curve || !way.driver) return null;
  const network = toWayNetwork(way);
  // Thirty third octaves share the voltage; those below the range are cut by any careful user
  const travel = ISO_THIRD_OCTAVE_BANDS_HZ.filter((hz) => hz >= lowestHz && hz <= 2000)
    .map((hz) => {
      const { re, im } = gain(hz);
      const perVolt = solveBox(network, hz, 1).excursionPeakM / Math.SQRT2;
      return perVolt ** 2 * (re * re + im * im);
    })
    .reduce((sum, square) => sum + square / 30, 0);
  return (way.driver.xmaxMm * 1e-3) / (2 * Math.sqrt(travel));
}

/** Level of a way by frequency, as published or calculated, with its phase. */
function soundOfWay(way: RecipeWay, widthCm: number): (hz: number) => ComplexSample {
  const { curve } = way;
  // The box model counts as the makers of drivers do: a mouth in a large wall
  const inBox = (hz: number, sound: ComplexSample): ComplexSample =>
    way.measuredIn === 'wall' || !curve ? multiply(sound, boxStep(widthCm, hz)) : sound;
  if (curve) {
    const phases = new Map<number, number>();
    return (hz) => {
      const phase = phases.get(hz) ?? minimumPhaseRad((f) => readCurve(curve, f), hz);
      phases.set(hz, phase);
      return inBox(hz, polar(readCurve(curve, hz), phase));
    };
  }
  const network = toWayNetwork(way);
  return (hz) => {
    // The narrow peaks of a horn as a third octave of noise shows them
    const around = [-2, -1, 0, 1, 2].map((i) => solveBox(network, hz * 2 ** (i / 15), TEST_VOLTS));
    const power = mean(around.map((r) => 10 ** (r.pressureDb / 10)));
    return inBox(hz, polar(10 * Math.log10(power), around[2].phaseRad));
  };
}

/** Delays and polarities of all ways: as stated, the others lined up with their neighbour. */
function settleDelays(
  ways: readonly RecipeWay[],
  arrive: (way: number, hz: number) => ComplexSample,
): { readonly delaySec: number; readonly invert: boolean }[] {
  const settled = ways.map(({ delayMs, invert = false }) =>
    delayMs === undefined ? null : { delaySec: delayMs / 1000, invert },
  );
  // The highest way with a stated delay leads; without any, the highest way of all
  const stated = settled.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  const anchor = stated[stated.length - 1] ?? ways.length - 1;
  settled[anchor] ??= { delaySec: 0, invert: ways[anchor].invert ?? false };
  const follow = (i: number, neighbour: number): void => {
    const known = settled[neighbour];
    if (settled[i] || !known) return;
    const lower = ways[Math.min(i, neighbour)].lowpass?.hz;
    const upper = ways[Math.max(i, neighbour)].highpass?.hz;
    const crossover = Math.sqrt((lower ?? upper ?? 1000) * (upper ?? lower ?? 1000));
    const { delaySec, invert } = lineUp(
      (hz) => arrive(i, hz),
      (hz) => arrive(neighbour, hz),
      crossover,
    );
    settled[i] = { delaySec: known.delaySec + delaySec, invert: invert !== known.invert };
  };
  for (let i = anchor - 1; i >= 0; i--) follow(i, i + 1);
  for (let i = anchor + 1; i < ways.length; i++) follow(i, i - 1);
  return settled.map((s) => s ?? { delaySec: 0, invert: false });
}

/** Calculates the recipe of a top and makes a loudspeaker of it that the app can place. */
export function buildTopFromRecipe(recipe: TopRecipe): TopResult {
  if (recipe.format !== RECIPE_FORMAT) throw new Error('This file is not a speaker recipe.');
  const { width, height, depth } = recipe.sizeCm;
  const bare = recipe.ways.map((way) => {
    return { way, sound: soundOfWay(way, width), filter: filterOf(way) };
  });

  // Levels: the mean of each way in the middle of its range, brought down to that of the quietest
  const levels = bare.map(({ way, sound }) => {
    const from = way.highpass?.hz ?? 100;
    const to = way.lowpass?.hz ?? 12500;
    const inner = TOP_GRID_HZ.filter((hz) => hz >= from * 1.12 && hz <= to / 1.12);
    return mean((inner.length > 0 ? inner : [Math.sqrt(from * to)]).map((hz) => toDb(sound(hz))));
  });
  const quietest = Math.min(...levels);
  const tuned = bare.map(({ way, sound, filter }, i) => {
    const gainDb = way.gainDb ?? Math.round((quietest - levels[i]) * 10) / 10;
    const gain = 10 ** (gainDb / 20);
    return {
      way,
      gainDb,
      filter: (hz: number): ComplexSample => {
        const { re, im } = filter(hz);
        return { re: re * gain, im: im * gain };
      },
      sound,
    };
  });

  // As it arrives in front: behind the filter, and later by the depth of its horn
  const arrive = (i: number, hz: number): ComplexSample =>
    multiply(
      multiply(tuned[i].sound(hz), tuned[i].filter(hz)),
      polar(0, (-2 * Math.PI * hz * (tuned[i].way.depthCm ?? 0)) / 100 / SOUND_SPEED),
    );
  const delays = settleDelays(recipe.ways, arrive);
  const earliest = Math.min(...delays.map((d) => d.delaySec));

  // The highest way is the common reference: its short waves notice a wrong place first
  const top = recipe.ways[recipe.ways.length - 1];
  const sounds: WaySound[] = tuned.map(({ way, sound, filter }, i) => ({
    name: way.name,
    onAxis: TOP_GRID_HZ.map((hz) =>
      multiply(
        multiply(sound(hz), filter(hz)),
        polar(
          0,
          -2 * Math.PI * hz * (delays[i].delaySec - earliest) + (delays[i].invert ? Math.PI : 0),
        ),
      ),
    ),
    halfAnglesDeg: TOP_GRID_HZ.map((hz) => readHalfAngles(way.coverage, hz, { width, height })),
    place: {
      x: ((top.depthCm ?? 0) - (way.depthCm ?? 0)) / 100,
      y: ((way.leftCm ?? 0) - (top.leftCm ?? 0)) / 100,
      z: (way.heightCm - top.heightCm) / 100,
    },
  }));
  const { balloon, onAxisDb } = joinWays(sounds);
  if (!onAxisDb.every(Number.isFinite)) {
    throw new Error('The recipe gives no usable curve: check its figures.');
  }

  const peak = Math.max(...onAxisDb);
  const heard = TOP_GRID_HZ.filter((_, k) => onAxisDb[k] >= peak - 10);
  const low3dB = Math.round(recipe.ways[0].highpass?.hz ?? heard[0]);
  const high3dB = Math.round(heard[heard.length - 1]);
  const band = TOP_GRID_HZ.map((hz, k) => ({ hz, db: onAxisDb[k] })).filter(
    ({ hz }) => hz >= low3dB && hz <= high3dB && ISO_THIRD_OCTAVE_BANDS_HZ.includes(hz),
  );
  const bandLevelDb = 10 * Math.log10(mean(band.map(({ db }) => 10 ** (db / 10))));
  const limits = tuned.map(({ way, filter }) => {
    const power = Math.sqrt(way.powerW * way.ohm) * 10 ** (noiseLossDb(filter) / 20);
    const travel = travelLimitV(way, filter, low3dB) ?? Infinity;
    return {
      limitV: Math.min(power, travel),
      limitedBy: travel < power ? ('travel' as const) : ('power' as const),
    };
  });
  const maxLevelDb =
    bandLevelDb + 20 * Math.log10(Math.min(...limits.map((l) => l.limitV)) / TEST_VOLTS);
  /** Full angle to the -6 dB points across (0) or up and down (1). */
  const angleAt = (index: 0 | 1, hz: number): number => {
    const k = TOP_GRID_HZ.indexOf(hz);
    const column = Array.from(
      { length: 37 },
      (_, p) => balloon.attenuationDb[(k * 36 + index * 9) * 37 + p],
    );
    const p = column.findIndex((db) => db <= -6);
    if (p < 1) return 360;
    return 2 * 5 * (p - 1 + (column[p - 1] + 6) / (column[p - 1] - column[p]));
  };
  const nominal = (index: 0 | 1): number =>
    Math.round(Math.cbrt([2000, 4000, 8000].reduce((all, hz) => all * angleAt(index, hz), 1)));

  const speaker: SpeakerDefinition = {
    id: `recipe-${slugify(recipe.name, 'speaker')}`,
    name: recipe.name,
    manufacturer: recipe.manufacturer ?? 'DIY',
    category: 'point-source',
    origin: 'spec-builder',
    description: `Calculated from a recipe: ${recipe.ways.map((way) => way.parts).join('; ')}. Not measured.`,
    importNotes: recipe.assumed,
    dimensionsMeters: { width: width / 100, height: height / 100, depth: depth / 100 },
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    soundOffsetM: {
      x: depth / 200 - (top.depthCm ?? 0) / 100,
      y: (top.leftCm ?? 0) / 100,
      z: (top.heightCm - height / 2) / 100,
    },
    nominalDispersionDeg: { horizontal: nominal(0), vertical: nominal(1) },
    passbandHz: { low3dB, high3dB },
    sensitivity1W1mDbSpl: Math.round(bandLevelDb * 10) / 10,
    maxContinuousSpl1mDb: Math.round(maxLevelDb * 10) / 10,
    balloon: {
      ...balloon,
      onAxisMagDb: Float32Array.from(
        onAxisDb,
        (db) => Math.round((db - bandLevelDb) * 1000) / 1000,
      ),
    },
  };
  return {
    speaker,
    onAxisDb,
    gridHz: TOP_GRID_HZ,
    bandLevelDb,
    ways: tuned.map(({ way, gainDb }, i) => ({
      name: way.name,
      gainDb,
      delayMs: Math.round((delays[i].delaySec - earliest) * 1e5) / 100,
      invert: delays[i].invert,
      ...limits[i],
      onAxisDb: sounds[i].onAxis.map(toDb),
    })),
  };
}
