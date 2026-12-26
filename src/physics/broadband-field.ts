// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Level of a broadband signal at any point from many tones per 1/3 octave. The sum is that of
 * `evaluatePointSplDb`, tone by tone; what makes it fast is the order of the work:
 *
 * - Sine and cosine only for the first tone of each group and the step to the next one, in the lowest
 *   octave: a tone an octave up has twice the phase, so its phasor is the square.
 * - Loudspeakers with the same balloon and filters add up first, and pass the filters once together.
 *   Gain, polarity and delay belong to the path: a delay is a longer way.
 * - The balloon as rows by direction, see `directivity-rows.ts`.
 */

import { computeAirAbsorptionDbPerMeter, computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import type { ProjectScene, SummationSettings } from '../model/project-types.js';
import type { BroadbandTones } from './broadband-tones.js';
import { sampleDirectivityBalloon, type DirectivityBalloon } from './directivity-balloon.js';
import {
  DirectivityRowsCache,
  createGainRows,
  createPhaseRows,
  placeTones,
  type DirectivityRows,
  type ToneNodes,
} from './directivity-rows.js';
import type { ActiveRadiator } from './radiator-expander.js';
import { computeCoherentShare } from './summation-mode.js';
import { MIN_PROPAGATION_DISTANCE_M, type Mat3, type Vec3 } from './transform3d.js';

const LN10_OVER_20 = Math.LN10 / 20;
const RAD_TO_DEG = 180 / Math.PI;
const BANDS_PER_OCTAVE = 3;

/** Longest run of tones with one start, over which the air absorption in dB is a straight line. */
const MAX_GROUP_TONES = 8;

/** Smallest argument of `sin(u) / u` at the highest tone: the factor is 1 there to 1e-9. */
const MIN_LINE_ARGUMENT = 1e-4;

/** 30 bands of 32 tones, and the groups of 30 bands of 4 tones or 32 tones in eights. */
const MAX_TONES = 960;
const MAX_GROUPS = 120;

const cache = new DirectivityRowsCache();

/** The tones, in groups of equal steps, and what the way to a point does to them. */
interface ToneGroups {
  readonly tones: BroadbandTones;
  readonly toneCount: number;
  /** Tones of a group, 4 or 8. */
  readonly groupTones: number;
  readonly groupCount: number;
  readonly groupsPerBand: number;
  /** Groups of the lowest octave, whose phasors are computed; all others are squares. */
  readonly lowGroups: number;
  readonly wavenumbers: Float64Array;
  /** Absorption of the air at each tone, in nepers per metre. */
  readonly airNpPerM: Float64Array;
  /** The same at the first tone of each group, and what each further tone adds. */
  readonly airAtStart: Float64Array;
  readonly airPerTone: Float64Array;
}

function groupTones(
  tones: BroadbandTones,
  tonesPerBand: number,
  { atmosphere }: ProjectScene,
): ToneGroups {
  const { frequenciesHz } = tones;
  const speedMps = computeSpeedOfSoundMpS(atmosphere);
  const size = Math.min(MAX_GROUP_TONES, tonesPerBand);
  const groupCount = frequenciesHz.length / size;
  const groupsPerBand = tonesPerBand / size;
  const airNpPerM = frequenciesHz.map(
    (hz) => computeAirAbsorptionDbPerMeter(hz, atmosphere) * LN10_OVER_20,
  );
  const starts = Array.from({ length: groupCount }, (_, g) => g * size);
  return {
    tones,
    toneCount: frequenciesHz.length,
    groupTones: size,
    groupCount,
    groupsPerBand,
    lowGroups: Math.min(groupCount, BANDS_PER_OCTAVE * groupsPerBand),
    wavenumbers: frequenciesHz.map((hz) => (2 * Math.PI * hz) / speedMps),
    airNpPerM,
    airAtStart: Float64Array.from(starts, (s) => airNpPerM[s]),
    airPerTone: Float64Array.from(
      starts,
      (s) => (airNpPerM[s + size - 1] - airNpPerM[s]) / (size - 1),
    ),
  };
}

/** One way from a loudspeaker to the point, direct or through a reflector. */
interface Ray {
  readonly position: Vec3;
  readonly basis: Mat3;
  /** Level at 1 m, gain, polarity and reflection. */
  readonly gain: number;
  /** Way that the sound covers during the electronic delay. */
  readonly delayM: number;
  /** Half the height of the waveguide, 0 without one. */
  readonly halfLineM: number;
}

/** Rays that share a balloon and filters, of one source unless all sources add with their phase. */
interface RayBundle {
  readonly rows: DirectivityRows;
  /** Set for a balloon with off-axis phase, whose rows hold its own frequencies. */
  readonly phase: PhaseBalloon | null;
  readonly rays: Ray[];
  /** Filters, balloon on its axis and root of the weight at each tone. */
  readonly driveRe: Float64Array;
  readonly driveIm: Float64Array;
}

interface PhaseBalloon {
  readonly balloon: DirectivityBalloon;
  readonly nodes: ToneNodes;
  /** Level in nepers and phase towards the present point, at each frequency of the balloon. */
  readonly levelNp: Float64Array;
  readonly phaseRad: Float64Array;
}

function describeFilters({ dspChain, balloon }: ActiveRadiator, balloonIndex: number): string {
  const sections = dspChain.sections.map(({ b0, b1, b2, a1, a2 }) => [b0, b1, b2, a1, a2].join());
  const isPhase = balloon.offAxisPhaseRad ? 'phase' : '';
  return [balloonIndex, isPhase, ...sections].join('|');
}

/** Bundles of the radiators of one source, or of all. */
function bundleRays(
  radiators: readonly ActiveRadiator[],
  groups: ToneGroups,
  speedMps: number,
  balloons: readonly DirectivityBalloon[],
  rowsOf: readonly DirectivityRows[],
): RayBundle[] {
  const { tones, wavenumbers } = groups;
  const { frequenciesHz, energyWeights } = tones;
  const bundles = new Map<string, RayBundle>();
  for (const rad of radiators) {
    const { balloon, dspChain, waveguideHeightM } = rad;
    const index = balloons.indexOf(balloon);
    const key = `${describeFilters(rad, index)}|${waveguideHeightM > 0 ? 'line' : ''}`;
    let bundle = bundles.get(key);
    if (!bundle) {
      const driveRe = new Float64Array(frequenciesHz.length);
      const driveIm = new Float64Array(frequenciesHz.length);
      const filters = { ...dspChain, delaySeconds: 0, linearGainSigned: 1 };
      const phase: PhaseBalloon | null = balloon.offAxisPhaseRad
        ? {
            balloon,
            nodes: placeTones(balloon.frequenciesHz, frequenciesHz),
            levelNp: new Float64Array(balloon.frequenciesHz.length),
            phaseRad: new Float64Array(balloon.frequenciesHz.length),
          }
        : null;
      frequenciesHz.forEach((hz, k) => {
        const h = evaluateCompiledDspAtFrequency(filters, hz);
        // The phase of such a balloon turns with the direction, so its axis goes with the ray
        const axis = phase
          ? { re: 1, im: 0 }
          : sampleDirectivityBalloon(balloon, 0, 0, hz).linearComplex;
        // `sin(u) / u` with `u` in proportion to the wavenumber: the ray brings the rest
        const scale = Math.sqrt(energyWeights[k]) / (waveguideHeightM > 0 ? wavenumbers[k] : 1);
        driveRe[k] = (h.re * axis.re - h.im * axis.im) * scale;
        driveIm[k] = (h.re * axis.im + h.im * axis.re) * scale;
      });
      bundle = { rows: rowsOf[index], phase, rays: [], driveRe, driveIm };
      bundles.set(key, bundle);
    }
    const gain = Math.exp(rad.drive1mDbSpl * LN10_OVER_20) * dspChain.linearGainSigned;
    const common = { delayM: dspChain.delaySeconds * speedMps, halfLineM: 0.5 * waveguideHeightM };
    bundle.rays.push({ position: rad.position, basis: rad.basis, gain, ...common });
    for (const { pose, reflectionFactor } of rad.imagePoses) {
      bundle.rays.push({ ...pose, gain: gain * reflectionFactor, ...common });
    }
  }
  return [...bundles.values()];
}

/** `exp(-x)` for `x` from 0 on: a series where it is as good, which it is for most groups. */
function decay(x: number): number {
  return x < 0.03 ? 1 - x * (1 - x * (0.5 - x * (1 / 6 - x * (1 / 24)))) : Math.exp(-x);
}

/**
 * Writes cosine and sine of `phase`, right to 1e-10: series over a quarter of the angle within half a
 * turn, doubled twice. Half the time of `Math.cos` and `Math.sin`.
 */
function writePhasor(phase: number, re: Float64Array, im: Float64Array, at: number): void {
  const turns = phase * (0.5 / Math.PI);
  const x = (turns - Math.floor(turns + 0.5)) * (0.5 * Math.PI);
  const q = x * x;
  const sin =
    x * (1 - q * (1 / 6 - q * (1 / 120 - q * (1 / 5040 - q * (1 / 362880 - q * (1 / 39916800))))));
  const cos =
    1 -
    q *
      (1 / 2 -
        q * (1 / 24 - q * (1 / 720 - q * (1 / 40320 - q * (1 / 3628800 - q * (1 / 479001600))))));
  const sin2 = 2 * sin * cos;
  re[at] = 1 - 2 * sin2 * sin2;
  im[at] = 2 * sin2 * (1 - 2 * sin * sin);
}

// Scratch of the loops, not of each evaluator: only for arrays that never change does the compiler
// know address and length: made in the evaluator, the loops take a third longer

// Phasor at the start of each group and from one tone to the next
const startRe = new Float64Array(MAX_GROUPS);
const startIm = new Float64Array(MAX_GROUPS);
const stepRe = new Float64Array(MAX_GROUPS);
const stepIm = new Float64Array(MAX_GROUPS);
// The same for the waveguide
const lineStartRe = new Float64Array(MAX_GROUPS);
const lineStartIm = new Float64Array(MAX_GROUPS);
const lineStepRe = new Float64Array(MAX_GROUPS);
const lineStepIm = new Float64Array(MAX_GROUPS);

// Phasor of each tone, for a balloon with off-axis phase
const toneRe = new Float64Array(MAX_TONES);
const toneIm = new Float64Array(MAX_TONES);
// Amplitude of the balloon, times the sine of the waveguide, towards the point
const gains = new Float64Array(MAX_TONES);
// Sums of a bundle before its filters, of a source, and of all
const bundleRe = new Float64Array(MAX_TONES);
const bundleIm = new Float64Array(MAX_TONES);
const sourceRe = new Float64Array(MAX_TONES);
const sourceIm = new Float64Array(MAX_TONES);
const totalRe = new Float64Array(MAX_TONES);
const totalIm = new Float64Array(MAX_TONES);

/** Phasors of `wavenumber * lengthM` at the start of each group and per tone. */
function turn(
  lengthM: number,
  groups: ToneGroups,
  re: Float64Array,
  im: Float64Array,
  perToneRe: Float64Array,
  perToneIm: Float64Array,
): void {
  const { groupTones: size, groupCount, groupsPerBand, lowGroups, wavenumbers } = groups;
  for (let g = 0; g < lowGroups; g++) {
    const first = g * size;
    writePhasor(wavenumbers[first] * lengthM, re, im, g);
    if (g % groupsPerBand === 0) {
      const step = wavenumbers[first + 1] - wavenumbers[first];
      writePhasor(step * lengthM, perToneRe, perToneIm, g);
    } else {
      perToneRe[g] = perToneRe[g - 1];
      perToneIm[g] = perToneIm[g - 1];
    }
  }
  for (let g = lowGroups; g < groupCount; g++) {
    const sin = im[g - lowGroups];
    const stepSin = perToneIm[g - lowGroups];
    re[g] = 1 - 2 * sin * sin;
    im[g] = 2 * sin * re[g - lowGroups];
    perToneRe[g] = 1 - 2 * stepSin * stepSin;
    perToneIm[g] = 2 * stepSin * perToneRe[g - lowGroups];
  }
}

// The loops below are written out for 4 tones, the smallest group: in this form they take 70 % of the
// time, and the one with the filters 40 %

/** Amplitudes of the balloon in the direction that `rows` was aimed at. */
function readGains({ values, starts, shares }: DirectivityRows, toneCount: number): void {
  const a = starts[0];
  const b = starts[1];
  const c = starts[2];
  const d = starts[3];
  const wa = shares[0];
  const wb = shares[1];
  const wc = shares[2];
  const wd = shares[3];
  if (wc === 0 && wd === 0) {
    for (let k = 0; k < toneCount; k += 4) {
      gains[k] = wa * values[a + k] + wb * values[b + k];
      gains[k + 1] = wa * values[a + k + 1] + wb * values[b + k + 1];
      gains[k + 2] = wa * values[a + k + 2] + wb * values[b + k + 2];
      gains[k + 3] = wa * values[a + k + 3] + wb * values[b + k + 3];
    }
    return;
  }
  for (let k = 0; k < toneCount; k += 4) {
    const k1 = k + 1;
    const k2 = k + 2;
    const k3 = k + 3;
    gains[k] = wa * values[a + k] + wb * values[b + k] + wc * values[c + k] + wd * values[d + k];
    gains[k1] =
      wa * values[a + k1] + wb * values[b + k1] + wc * values[c + k1] + wd * values[d + k1];
    gains[k2] =
      wa * values[a + k2] + wb * values[b + k2] + wc * values[c + k2] + wd * values[d + k2];
    gains[k3] =
      wa * values[a + k3] + wb * values[b + k3] + wc * values[c + k3] + wd * values[d + k3];
  }
}

/** Multiplies the amplitudes by the sine of the waveguide. */
function applyLine(reachM: number, groups: ToneGroups): void {
  const { toneCount } = groups;
  const inGroup = groups.groupTones - 1;
  turn(reachM, groups, lineStartRe, lineStartIm, lineStepRe, lineStepIm);
  // At equal steps, a sine is `2 cos(step)` times the one before less the one before that
  let sin = 0;
  let before = 0;
  let twice = 0;
  for (let k = 0, g = 0; k < toneCount; k += 4) {
    if ((k & inGroup) === 0) {
      sin = lineStartIm[g];
      before = sin * lineStepRe[g] - lineStartRe[g] * lineStepIm[g];
      twice = 2 * lineStepRe[g];
      g++;
    }
    gains[k] *= sin;
    before = twice * sin - before;
    gains[k + 1] *= before;
    sin = twice * before - sin;
    gains[k + 2] *= sin;
    before = twice * sin - before;
    gains[k + 3] *= before;
    sin = twice * before - sin;
  }
}

/** Adds the amplitudes to the bundle with the phase of `pathM` and the air of `distanceM`. */
function addRay(distanceM: number, pathM: number, gain: number, groups: ToneGroups): void {
  const { toneCount, airAtStart, airPerTone } = groups;
  // The tones of a group are a power of 2
  const inGroup = groups.groupTones - 1;
  turn(-pathM, groups, startRe, startIm, stepRe, stepIm);
  let re = 0;
  let im = 0;
  let turnRe = 0;
  let turnIm = 0;
  let next = 0;
  let amplitude = 0;
  for (let k = 0, g = 0; k < toneCount; k += 4) {
    if ((k & inGroup) === 0) {
      const start = gain * decay(airAtStart[g] * distanceM);
      const air = decay(airPerTone[g] * distanceM);
      re = startRe[g] * start;
      im = startIm[g] * start;
      turnRe = stepRe[g] * air;
      turnIm = stepIm[g] * air;
      g++;
    }
    amplitude = gains[k];
    bundleRe[k] += re * amplitude;
    bundleIm[k] += im * amplitude;
    next = re * turnRe - im * turnIm;
    im = re * turnIm + im * turnRe;
    re = next;
    amplitude = gains[k + 1];
    bundleRe[k + 1] += re * amplitude;
    bundleIm[k + 1] += im * amplitude;
    next = re * turnRe - im * turnIm;
    im = re * turnIm + im * turnRe;
    re = next;
    amplitude = gains[k + 2];
    bundleRe[k + 2] += re * amplitude;
    bundleIm[k + 2] += im * amplitude;
    next = re * turnRe - im * turnIm;
    im = re * turnIm + im * turnRe;
    re = next;
    amplitude = gains[k + 3];
    bundleRe[k + 3] += re * amplitude;
    bundleIm[k + 3] += im * amplitude;
    next = re * turnRe - im * turnIm;
    im = re * turnIm + im * turnRe;
    re = next;
  }
}

/**
 * A balloon with off-axis phase: level in dB and phase are straight lines over the logarithm of the
 * frequency, as in `sampleDirectivityBalloon`, so every tone takes its own sine and exponential.
 */
function addPhaseRay(
  rows: DirectivityRows,
  phase: PhaseBalloon,
  distanceM: number,
  pathM: number,
  gain: number,
  lineReachM: number,
  { toneCount, wavenumbers, airNpPerM }: ToneGroups,
): void {
  const { values, starts, shares } = rows;
  const { balloon, nodes, levelNp, phaseRad } = phase;
  const { below, above, share } = nodes;
  const { onAxisMagDb, onAxisPhaseRad } = balloon;
  const count = levelNp.length;
  for (let f = below[0]; f <= above[toneCount - 1]; f++) {
    let db = onAxisMagDb[f];
    let re = 0;
    let im = 0;
    for (let c = 0; c < 4; c++) {
      const at = starts[c] + f;
      db += shares[c] * values[at];
      re += shares[c] * values[at + count];
      im += shares[c] * values[at + 2 * count];
    }
    levelNp[f] = db * LN10_OVER_20;
    phaseRad[f] = onAxisPhaseRad[f] + Math.atan2(im, re);
  }
  for (let k = 0; k < toneCount; k++) {
    const f = below[k];
    const next = above[k];
    const t = share[k];
    let turnRad = phaseRad[next] - phaseRad[f];
    // The shorter way round
    while (turnRad > Math.PI) turnRad -= 2 * Math.PI;
    while (turnRad < -Math.PI) turnRad += 2 * Math.PI;
    let amplitude =
      gain * Math.exp(levelNp[f] + (levelNp[next] - levelNp[f]) * t - airNpPerM[k] * distanceM);
    if (lineReachM !== 0) amplitude *= Math.sin(wavenumbers[k] * lineReachM);
    const angle = phaseRad[f] + turnRad * t - wavenumbers[k] * pathM;
    writePhasor(angle, toneRe, toneIm, k);
    bundleRe[k] += amplitude * toneRe[k];
    bundleIm[k] += amplitude * toneIm[k];
  }
}

/** Adds up the rays of a bundle at the point, before its filters. */
function sumRays({ rows, phase, rays }: RayBundle, receptor: Vec3, groups: ToneGroups): void {
  const { toneCount, wavenumbers } = groups;
  const minLineReachM = MIN_LINE_ARGUMENT / wavenumbers[toneCount - 1];
  bundleRe.fill(0, 0, toneCount);
  bundleIm.fill(0, 0, toneCount);
  for (const ray of rays) {
    const { position, basis } = ray;
    const dx = receptor.x - position.x;
    const dy = receptor.y - position.y;
    const dz = receptor.z - position.z;
    const rawM = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const distanceM = Math.max(MIN_PROPAGATION_DISTANCE_M, rawM);
    let polarDeg = 0;
    let meridianDeg = 0;
    let sinElevation = 0;
    if (rawM >= 1e-9) {
      const front = (basis[0] * dx + basis[3] * dy + basis[6] * dz) / rawM;
      const left = basis[1] * dx + basis[4] * dy + basis[7] * dz;
      const up = basis[2] * dx + basis[5] * dy + basis[8] * dz;
      polarDeg = Math.acos(Math.max(-1, Math.min(1, front))) * RAD_TO_DEG;
      meridianDeg = Math.atan2(up, left) * RAD_TO_DEG;
      if (meridianDeg < 0) meridianDeg += 360;
      sinElevation = up / rawM;
    }
    rows.aim(polarDeg, meridianDeg);

    const pathM = distanceM + ray.delayM;
    let gain = ray.gain / distanceM;
    let lineReachM = 0;
    if (ray.halfLineM > 0) {
      // Even in the angle; the filters hold the division by the wavenumber
      lineReachM = Math.max(minLineReachM, Math.abs(ray.halfLineM * sinElevation));
      gain /= lineReachM;
    }
    if (phase) {
      addPhaseRay(rows, phase, distanceM, pathM, gain, lineReachM, groups);
      continue;
    }
    readGains(rows, toneCount);
    if (lineReachM > 0) applyLine(lineReachM, groups);
    addRay(distanceM, pathM, gain, groups);
  }
}

/** Passes the sums of `bundle` through its filters and adds them. */
function addBundle(
  { driveRe, driveIm }: RayBundle,
  toneCount: number,
  re: Float64Array,
  im: Float64Array,
): void {
  let x = 0;
  let y = 0;
  let u = 0;
  let v = 0;
  for (let k = 0; k < toneCount; k += 4) {
    x = bundleRe[k];
    y = bundleIm[k];
    u = driveRe[k];
    v = driveIm[k];
    re[k] += u * x - v * y;
    im[k] += u * y + v * x;
    x = bundleRe[k + 1];
    y = bundleIm[k + 1];
    u = driveRe[k + 1];
    v = driveIm[k + 1];
    re[k + 1] += u * x - v * y;
    im[k + 1] += u * y + v * x;
    x = bundleRe[k + 2];
    y = bundleIm[k + 2];
    u = driveRe[k + 2];
    v = driveIm[k + 2];
    re[k + 2] += u * x - v * y;
    im[k + 2] += u * y + v * x;
    x = bundleRe[k + 3];
    y = bundleIm[k + 3];
    u = driveRe[k + 3];
    v = driveIm[k + 3];
    re[k + 3] += u * x - v * y;
    im[k + 3] += u * y + v * x;
  }
}

/** How the sources add up, one list of radiators per source; `null` when all add with their phase. */
export interface BroadbandSourceMix {
  readonly sources: ReadonlyArray<readonly ActiveRadiator[]>;
  readonly settings: SummationSettings;
}

/** Prepares the tables once and returns the level in dB at any point. */
export function createBroadbandLevelEvaluator(
  scene: ProjectScene,
  radiators: readonly ActiveRadiator[],
  tones: BroadbandTones,
  tonesPerBand: number,
  mix: BroadbandSourceMix | null,
): (receptor: Vec3) => number {
  const groups = groupTones(tones, tonesPerBand, scene);
  const { frequenciesHz } = tones;
  const { toneCount } = groups;
  const speedMps = computeSpeedOfSoundMpS(scene.atmosphere);

  const balloons = [...new Set(radiators.map(({ balloon }) => balloon))];
  const rowsOf = cache.take(
    balloons,
    `${frequenciesHz[0]}:${toneCount}:${tonesPerBand}`,
    (balloon, maxBytes) =>
      balloon.offAxisPhaseRad
        ? createPhaseRows(balloon, maxBytes)
        : createGainRows(balloon, placeTones(balloon.frequenciesHz, frequenciesHz), maxBytes),
  );
  const sources = (mix ? mix.sources : [radiators]).map((own) =>
    bundleRays(own, groups, speedMps, balloons, rowsOf),
  );

  if (!mix) {
    return (receptor) => {
      totalRe.fill(0, 0, toneCount);
      totalIm.fill(0, 0, toneCount);
      for (const bundle of sources[0]) {
        sumRays(bundle, receptor, groups);
        addBundle(bundle, toneCount, totalRe, totalIm);
      }
      let energy = 0;
      for (let k = 0; k < toneCount; k++) {
        energy += totalRe[k] * totalRe[k] + totalIm[k] * totalIm[k];
      }
      return energyToDb(energy);
    };
  }

  const shares = frequenciesHz.map((hz) => computeCoherentShare(hz, mix.settings));
  // The tones rise: with their phase below, as power above, and a part of both in between
  const mixedStart = countTones(shares, (share) => share === 1);
  const mixedEnd = countTones(shares, (share) => share > 0);
  return (receptor) => {
    totalRe.fill(0, 0, toneCount);
    totalIm.fill(0, 0, toneCount);
    let energy = 0;
    for (const bundles of sources) {
      sourceRe.fill(0, 0, toneCount);
      sourceIm.fill(0, 0, toneCount);
      for (const bundle of bundles) {
        sumRays(bundle, receptor, groups);
        addBundle(bundle, toneCount, sourceRe, sourceIm);
      }
      for (let k = 0; k < mixedEnd; k++) {
        totalRe[k] += sourceRe[k];
        totalIm[k] += sourceIm[k];
      }
      for (let k = mixedStart; k < toneCount; k++) {
        const re = sourceRe[k];
        const im = sourceIm[k];
        energy += (1 - shares[k]) * (re * re + im * im);
      }
    }
    for (let k = 0; k < mixedEnd; k++) {
      energy += shares[k] * (totalRe[k] * totalRe[k] + totalIm[k] * totalIm[k]);
    }
    return energyToDb(energy);
  };
}

/** Number of tones from the lowest one on that fulfil `test`. */
function countTones(shares: Float64Array, test: (share: number) => boolean): number {
  const end = shares.findIndex((share) => !test(share));
  return end < 0 ? shares.length : end;
}

function energyToDb(energy: number): number {
  return energy <= 1e-18 ? -120 : 10 * Math.log10(energy);
}
